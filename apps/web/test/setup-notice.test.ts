import { describe, expect, it } from "vitest";
import {
  JOIN_REJECTED_MESSAGE,
  REMOVED_MESSAGE,
  endedNotice,
  hiddenSetupView,
  joinRejectedUpdate,
  removedNotice,
} from "../src/app/lib/setup-notice";

const PROPER_NOUNS = new Set<string>();

const isSentenceCase = (text: string) => {
  const words = text.split(" ");
  if (!text.trim() || words.some((word) => !word)) return false;
  const [first, ...rest] = words;
  const firstOk = first.charAt(0) === first.charAt(0).toUpperCase() && first.charAt(0) !== first.charAt(0).toLowerCase() && first.slice(1) === first.slice(1).toLowerCase();
  return firstOk && rest.every((word) => PROPER_NOUNS.has(word) || word === word.toLowerCase());
};

describe("a waiting guest the host rejects", () => {
  it("shows the reason on setup", () => {
    const rejected = joinRejectedUpdate();
    expect(rejected.connectionState).toBe("error");
    expect(rejected.waitingMessage).toBeNull();
    expect(rejected.meetError.code).toBe("JOIN_REJECTED");
    expect(rejected.setupNotice).toEqual({ kind: "rejected", message: JOIN_REJECTED_MESSAGE });
  });

  it("shows the rejection with Try again when setup is hidden, not an ending", () => {
    const rejected = joinRejectedUpdate();
    const view = hiddenSetupView({
      notice: rejected.setupNotice,
      errorMessage: rejected.meetError.message,
      isLoading: false,
    });
    expect(view.headline).toBe("You weren't let in");
    expect(view.body).toBe(JOIN_REJECTED_MESSAGE);
    expect(view.action).toBe("retry");
    expect(view.busy).toBe(false);
  });

  it("says a removed person was removed, not that they were turned away or that it ended", () => {
    expect(removedNotice()).toEqual({ kind: "removed", message: REMOVED_MESSAGE });
    const view = hiddenSetupView({ notice: removedNotice(), errorMessage: "", isLoading: false });
    expect(view).toMatchObject({ headline: "You were removed", body: REMOVED_MESSAGE, action: "home" });
    expect(isSentenceCase(view.headline)).toBe(true);
  });

  it("keeps Webinar ended and Back to home for the ended kind only", () => {
    expect(
      hiddenSetupView({ notice: endedNotice("The webinar has ended."), errorMessage: "", isLoading: false }),
    ).toMatchObject({ headline: "Webinar ended", body: "The webinar has ended.", action: "home" });
  });

  it("uses sentence case for every hidden setup heading", () => {
    const headlines = [
      hiddenSetupView({ notice: joinRejectedUpdate().setupNotice, errorMessage: "", isLoading: false }).headline,
      hiddenSetupView({ notice: endedNotice("The webinar has ended."), errorMessage: "", isLoading: false }).headline,
      hiddenSetupView({ notice: null, errorMessage: "Something broke", isLoading: false }).headline,
      hiddenSetupView({ notice: null, errorMessage: "Room is not live yet", isLoading: false }).headline,
      hiddenSetupView({ notice: null, errorMessage: "", isLoading: true }).headline,
      hiddenSetupView({ notice: null, errorMessage: "", isLoading: false }).headline,
    ];
    for (const headline of headlines) expect(isSentenceCase(headline)).toBe(true);
  });
});
