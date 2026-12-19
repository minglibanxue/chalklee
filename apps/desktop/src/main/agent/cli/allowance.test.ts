import { describe, expect, it } from "vitest";
import { conversionFailureText, conversionServiceReason } from "../../../shared/conversion/failure";
import { cliErrorMessage } from "./agents";
import { allowanceResetAt, resetTimeText } from "./allowance";

const now = new Date(2026, 11, 19, 13, 20, 30).getTime();
const back = (raw: string, from = now) => { const at = allowanceResetAt(raw, from); return at === undefined ? undefined : resetTimeText(at, from); };
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("when a command-line tool's allowance is back", () => {
  it.each([
    ["You've hit your limit · resets 3pm", "15:00"],
    [`You've hit your limit · resets 3:30pm (${zone})`, "15:30"],
    ["5-hour limit reached ∙ resets 12am", "12月20日 0:00"],
    ["You've hit your weekly limit · resets Dec 22 at 3pm", "12月22日 15:00"],
    ["You've hit your weekly limit · resets Jan 2, 9am", "1月2日 9:00"],
    ["You've hit your usage limit. Try again in 2 hours 5 minutes.", "15:26"],
    ["You've hit your usage limit. Try again in 3 days 1 hour.", "12月22日 14:21"],
    ["You've hit your usage limit. Try again at 3:05 PM.", "15:05"],
    ["You've hit your usage limit. Try again at Dec 22nd, 2026 3:05 PM.", "12月22日 15:05"],
    ["近 7 天免费额度已用完，预计12月22日 15:54 恢复。", "12月22日 15:54"]
  ])("is read from “%s”", (raw, text) => expect(back(raw)).toBe(text));

  it.each([
    "Too many requests. Please try again later. (error code 710022004)", "429 额度已用尽，请访问以下链接，购买加量包以获取更多额度",
    "You've hit your limit · resets 3pm (Antarctica/Troll)", "You've hit your weekly limit · resets Feb 31 at 3pm",
    "You've hit your weekly limit · resets Dec 10 at 3pm", "You've hit your limit"
  ])("is left unsaid for “%s”", raw => expect(back(raw)).toBeUndefined());

  it("is told with the pause of a conversion, the same once it is kept", () => {
    const spent = cliErrorMessage("claude-code", "You've hit your limit · resets 3pm", false, now);
    expect(spent).toBe("Claude Code CLI 的使用额度已用完，预计 15:00 恢复。（You've hit your limit · resets 3pm）");
    const kept = conversionServiceReason(spent)!;
    expect(kept).toBe("Claude Code CLI 的额度已用完，预计 15:00 恢复");
    expect(conversionServiceReason(kept)).toBe(kept);
    expect(conversionServiceReason(conversionFailureText(spent))).toBe(kept);
    expect(conversionServiceReason(cliErrorMessage("codebuddy", "429 额度已用尽", false, now))).toBe("CodeBuddy CLI 的额度已用完");
  });
});
