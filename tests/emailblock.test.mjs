// P89: a message the person sends goes in front of them as one block they can copy, never spread over steps.
// On 27 Nov an invoice email for a client came as steps a. to d., which could not be pasted as one message.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanAsk } from "../src/asks.js";

const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); assert.match(e.message, re); return true; };
const BT = "`".repeat(3);

test("an email written across steps is refused with how to fix it; the same email in a block is taken", () => {
  const split = { kind: "action", text: "Send the updated invoice email from your mailbox", then: "The card tracks the payment.",
    how: "1. Delete invoice 3187 in Syncro.\n2. Email the client, subject \"Updated invoice\":\na. Hi Dr. Lee,\nb. Here is the updated invoice. It replaces 3187.\nc. Any questions, just reply. Sam\n3. Press Done." };
  assert.throws(() => cleanAsk(split), is(400, /between lines of three backticks/));
  const plain = { ...split, how: "1. Open Outlook and write to the client.\nHello there,\nThe invoice is attached." };
  assert.throws(() => cleanAsk(plain), is(400, /between lines of three backticks/));
  const approval = { kind: "approval", text: "Approve the reminder email to the client", then: "It is sent from the CRM.", how: "Dear Dr. Lee,\nA reminder that the invoice is due. Thank you." };
  assert.throws(() => cleanAsk(approval), is(400, /between lines of three backticks/));
  const block = { ...split, how: `1. Delete invoice 3187 in Syncro.\n2. Email the client this, subject "Updated invoice":\n${BT}\nHi Dr. Lee,\n\nHere is the updated invoice. It replaces 3187.\n\nAny questions, just reply. Sam\n${BT}\n3. Press Done.` };
  assert.ok(cleanAsk(block).how.includes("Hi Dr. Lee,"));
  // A step that mentions a greeting is not an email.
  assert.ok(cleanAsk({ ...split, how: "1. Open the welcome page.\n2. Check that it says hello to new users, then press Done." }));
});
