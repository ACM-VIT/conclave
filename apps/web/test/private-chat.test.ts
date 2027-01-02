import { describe, expect, it } from "vitest";
import { findPrivateRecipient, mentionTokenFor } from "../src/app/lib/private-chat";

const ME = "person_me#web";
const people = [
  { userId: ME, displayName: "Omar" },
  { userId: "person_1#web", displayName: "Alex" },
  { userId: "person_2#web", displayName: "Alex" },
  { userId: "person_3#web", displayName: "Tara Singh" },
  { userId: "person_4#web", displayName: "राहुल" },
  { userId: "person_5#web", displayName: "Mary Jane Watson" },
  { userId: "person_6#web", displayName: "Conclave" },
  { userId: "person_7#web", displayName: "Sam Jr." },
];
const label = (text: string, here = people) => findPrivateRecipient(text, here, ME)?.userId ?? null;

describe("who a message in the field will reach", () => {
  it.each([
    ["@tarasingh can you hear me?", "person_3#web"],
    ["  @TaraSingh: can you hear me?", "person_3#web"],
    ["@tarasingh ", "person_3#web"],
    ["/dm person_1 hi", "person_1#web"],
    ["@person_1 hi", "person_1#web"],
    ["@alex hi", null],
    ["@omar hi", null],
    ["@tarasingh", null],
    ["@conclave what did we decide?", null],
    ["@tarasingh ask @conclave", null],
    ["Thanks @tarasingh for the notes", null],
    ["@everyone lunch is here", null],
  ])("%j reaches %j", (text, userId) => {
    expect(label(text)).toBe(userId);
  });

  it("promises nobody a message to yourself from a second tab", () => {
    expect(label("@omar hi", [{ userId: "person_me#phone", displayName: "Omar" }])).toBeNull();
  });

  it("writes a name that reaches the person who was picked", () => {
    const picked = people.filter(({ userId }) => userId !== ME);
    expect(picked.map((person) => label(`@${mentionTokenFor(person, people, ME)} hi`))).toEqual(
      picked.map(({ userId }) => userId),
    );
  });
});
