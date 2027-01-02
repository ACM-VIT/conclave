import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import AudioOnlyNotice from "../src/app/components/AudioOnlyNotice";

it("offers the screen only where it can be shown", () => {
  const actions = (isStageTaken: boolean) =>
    renderToStaticMarkup(
      <AudioOnlyNotice
        hiddenPresenterName="Priya"
        isStageTaken={isStageTaken}
        onShowScreen={() => {}}
        onTurnOff={() => {}}
      />,
    );
  expect(actions(false)).toContain("Show screen");
  expect(actions(true)).not.toContain("Show screen");
  expect(actions(true)).toContain("Turn off");
});
