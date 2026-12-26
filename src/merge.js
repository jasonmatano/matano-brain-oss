// Production merges on a person's Approve (P68).
//
// A release is an approval ask that names the pull request: its repo, its number and the full commit the person
// is approving. When they press Approve, the Brain merges that pull request itself, with a merge commit, and only
// if its head is still that commit. A push after the ask went up means the person approved something else, so
// nothing is merged and the session asks again. Only repos on MERGE_REPOS (a Worker variable) are merged, and the
// GitHub token is the GITHUB_MERGE_TOKEN secret on the Worker, which only the owner sets.
import { HttpError } from "./cards.js";

const SHA = /^[0-9a-f]{40}$/;
// A failure only the person can fix comes with `person`: the action ask that puts it in their queue (card dc0f3ebb,
// item 6). New commits, a closed pull request or a conflict are the session's to fix, and go back to it as before.
const ACCESS = new Set([401, 403, 404]);
const NO_TOKEN = { text: "Give the Brain its GitHub merge token, so your approvals merge", how: "Make a fine-grained token at https://github.com/settings/personal-access-tokens/new with Contents and Pull requests set to Read and write on the repos the Brain merges.\nIn a terminal, in the Brain's repo folder: npx wrangler secret put GITHUB_MERGE_TOKEN --env production  (paste the token at the hidden prompt)" };
const access = (repo) => ({ text: `Let the Brain's GitHub merge token merge in ${repo}`, how: `Open https://github.com/settings/personal-access-tokens and open the Brain's merge token.\nUnder Repository access, add ${repo}.\nSet Contents and Pull requests to Read and write, and save.` });
const REPO = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;

/** The repos the Brain merges in, from the MERGE_REPOS variable, lower case. */
export function mergeRepos(env) {
  return String((env && env.MERGE_REPOS) || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** The merge an ask names, checked against the Brain's list. */
export function cleanMerge(m, repos) {
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new HttpError(400, "merge is {repo, pr, sha}");
  const unknown = Object.keys(m).filter((k) => !["repo", "pr", "sha"].includes(k));
  if (unknown.length) throw new HttpError(400, `not a merge field: ${unknown.join(", ")}`);
  if (!repos || !repos.length) throw new HttpError(400, "this Brain merges no repo yet; leave merge out and say how the release is merged in how");
  const repo = String(m.repo || "").trim().toLowerCase();
  if (!REPO.test(repo) || !repos.includes(repo)) throw new HttpError(400, `merge.repo ${m.repo} is not one the Brain merges (${repos.join(", ")})`);
  if (!Number.isInteger(m.pr) || m.pr < 1) throw new HttpError(400, "merge.pr is the pull request number");
  const sha = String(m.sha || "").trim().toLowerCase();
  if (!SHA.test(sha)) throw new HttpError(400, "merge.sha is the pull request's head commit, all 40 characters, so the person approves exactly that");
  return { repo, pr: m.pr, sha };
}

/**
 * Merge the pull request at the approved commit. Returns {ok: true, sha} with the merge commit, or {ok: false, why}
 * in words for the card. It never throws for something GitHub said.
 */
export async function mergePr(m, { token, fetch: f = fetch } = {}) {
  if (!token) return { ok: false, why: "the Brain has no GitHub token yet (the GITHUB_MERGE_TOKEN secret on the Worker)", person: NO_TOKEN };
  const url = `https://api.github.com/repos/${m.repo}/pulls/${m.pr}`;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "brain-merge", "x-github-api-version": "2022-11-28" };
  const read = async (r) => { try { return await r.json(); } catch { return {}; } };
  try {
    const got = await f(url, { headers });
    if (!got.ok) return { ok: false, why: `GitHub answered ${got.status} when the Brain read pull request ${m.pr}`, ...(ACCESS.has(got.status) ? { person: access(m.repo) } : {}) };
    const pr = await read(got);
    if (pr.merged) return { ok: false, why: `pull request ${m.pr} was already merged` };
    if (pr.state !== "open") return { ok: false, why: `pull request ${m.pr} is closed` };
    const main = (pr.base && pr.base.repo && pr.base.repo.default_branch) || "main";
    if (!pr.base || pr.base.ref !== main) return { ok: false, why: `pull request ${m.pr} goes into ${pr.base && pr.base.ref}, so it does not go into ${main} and is not a production merge` };
    const head = pr.head && pr.head.sha;
    if (head !== m.sha) return { ok: false, why: `new commits were pushed after you approved it (approved ${m.sha.slice(0, 7)}, now ${String(head || "").slice(0, 7)})` };
    const put = await f(`${url}/merge`, { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ sha: m.sha, merge_method: "merge" }) });
    const out = await read(put);
    if (!put.ok) return { ok: false, why: `GitHub refused the merge (${put.status}): ${String(out.message || "no reason given").slice(0, 200)}`, ...(ACCESS.has(put.status) ? { person: access(m.repo) } : {}) };
    return { ok: true, sha: out.sha };
  } catch (e) {
    return { ok: false, why: `the Brain could not reach GitHub: ${String(e && e.message || e).slice(0, 200)}` };
  }
}
