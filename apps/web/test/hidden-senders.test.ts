import { describe, expect, it } from "vitest";
import {
  messagesFromShownSenders,
  withSenderHidden,
  type HiddenSenders,
} from "../src/app/lib/hidden-senders";

const nobody: HiddenSenders = new Set();
const quote = { id: "m1", userId: "ben#phone", displayName: "Ben", content: "something nasty" };
const fromBen = { id: "m1", userId: "ben#phone", content: "something nasty" };
const answerToBen = { id: "m2", userId: "ana#laptop", content: "please stop", replyTo: quote };
const answerToAna = {
  id: "m3",
  userId: "cam#laptop",
  content: "I agree",
  replyTo: { ...quote, id: "m2", userId: "ana#laptop", displayName: "Ana", content: "please stop" },
};
const messages = [fromBen, answerToBen, answerToAna];

describe("hiding a person's messages", () => {
  it("keeps other people's replies but not the hidden words they quote", () => {
    const shown = messagesFromShownSenders(withSenderHidden(nobody, "ben#laptop"), messages);
    expect(shown.map(({ content }) => content)).toEqual(["please stop", "I agree"]);
    expect(JSON.stringify(shown)).not.toContain("something nasty");
    expect(shown[1]).toBe(answerToAna);
  });

  it("changes nothing when nobody is hidden", () => {
    expect(messagesFromShownSenders(nobody, messages)).toBe(messages);
  });
});
