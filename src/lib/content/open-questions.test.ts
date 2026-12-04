import { describe, expect, it } from "vitest";
import {
  approvalLockReason,
  heldForQuestionsMessage,
  checkBlend,
  cleanBlend,
  findOpenQuestions,
  findUnblendedAnswers,
  insertVerbatimAnswer,
  openItemCount,
  paragraphAt,
  replaceParagraph,
} from "./open-questions";

const LONG_DASH = String.fromCharCode(0x2014);

const STORY = [
  "# Not Yet Is an Answer",
  "",
  "In 2019 we launched into three markets at once.",
  "",
  "[MICHAEL: what did you get wrong, or what did you do, in this story? Two lines or a voice note.]",
  "",
  "The lesson took 18 months to land.",
].join("\n");

describe("findOpenQuestions", () => {
  it("finds a writer's placeholder with its asker, question and position", () => {
    const [q] = findOpenQuestions(STORY);
    expect(q.asker).toBe("MICHAEL");
    expect(q.question).toBe("what did you get wrong, or what did you do, in this story? Two lines or a voice note.");
    expect(STORY.slice(q.start, q.end)).toBe(q.placeholder);
    expect(q.placeholder.startsWith("[MICHAEL: ")).toBe(true);
  });

  it("finds other upper-case names and several questions, in order", () => {
    const body = "Intro [MARGOT: which clinic?] then [MICHAEL: the year?] end.";
    expect(findOpenQuestions(body).map((q) => q.asker)).toEqual(["MARGOT", "MICHAEL"]);
  });

  it("ignores markdown links, ordinary brackets and lower-case labels", () => {
    const body = "See [NICE: guidance](https://nice.org.uk) and [Source: BMJ 2020] and [note: tidy].";
    expect(findOpenQuestions(body)).toEqual([]);
  });

  it("leaves the writer's media and layout notes alone", () => {
    const body = [
      "[INFOGRAPHIC: three cards on readiness]",
      "[DIAGRAM: the elastic band]",
      "[IMAGE: heroImage]",
      "[[IMAGE: 1]]",
      "[[image: 1]]",
      "IMAGE PLACEMENT: hero",
    ].join("\n\n");
    expect(findOpenQuestions(body)).toEqual([]);
  });

  it("ignores reference-style links", () => {
    const body = "As [NICE: guide][1] says.\n\n[1]: https://nice.org.uk";
    expect(findOpenQuestions(body)).toEqual([]);
  });

  it("finds a request to a person without a question mark", () => {
    const body = "[MARGOT: confirm the clinic name] and [MICHAEL: add the year we launched]";
    expect(findOpenQuestions(body).map((q) => q.asker)).toEqual(["MARGOT", "MICHAEL"]);
  });

  it("treats any note to a person as open, however it is worded", () => {
    const notes = [
      "[MICHAEL: ...]",
      "[MICHAEL: Please add the year]",
      "[MICHAEL: two lines on the client's reaction]",
      "[MICHAEL: personal anecdote]",
      "[MICHAEL: a quote from Margot]",
      "[MICHAEL: your story from Zimmer here]",
      "[MICHAEL: 2 lines on the call]",
      "[JT: confirm]",
      "[EDITOR'S NOTE: Is this current?]",
      "[MICHAEL: 2019 or 2020? Which year?]",
      "[MICHAEL: 2019, what changed?]",
      "[MICHAEL: check https://nice.org.uk/x is still live]",
      "[MICHAEL: confirm the www.nhs.uk link]",
      "[MICHAEL: why?]:",
      "[MICHAEL: Can you send the 2019 deck at https://x]",
      "[MICHAEL: Is https://x right]",
      "[MICHAEL: the https://x link is broken, swap it]",
      "[MICHAEL: Your story https://x]",
      "[MICHAEL: 2019, please confirm]",
      "[MICHAEL: 2019 figure needs updating]",
      "[NHS: 2024 data]",
    ];
    for (const n of notes) expect(findOpenQuestions(`Text ${n} more.`), n).toHaveLength(1);
  });

  it("leaves image prompts alone", () => {
    expect(findOpenQuestions("[IMAGE PROMPT: what the hero shows?]")).toEqual([]);
  });

  it("counts any other bracketed note, because the publisher would print it", () => {
    const body = "[PHOTO: clinic waiting room] [CHART: referrals by month] [SOURCE: https://nice.org.uk/ng1]";
    expect(findOpenQuestions(body)).toHaveLength(3);
  });

  it("gives repeated identical placeholders distinct keys", () => {
    const body = "[MICHAEL: why?]\n\n[MICHAEL: why?]";
    const keys = findOpenQuestions(body).map((q) => q.key);
    expect(new Set(keys).size).toBe(2);
  });

  it("handles an empty body", () => {
    expect(findOpenQuestions(null)).toEqual([]);
    expect(findOpenQuestions("")).toEqual([]);
  });
});

describe("insertVerbatimAnswer", () => {
  it("puts the answer in word for word, visibly marked to be blended", () => {
    const [q] = findOpenQuestions(STORY);
    const out = insertVerbatimAnswer(STORY, q.key, "I said yes to all three. We should have said not yet.");
    expect(out).not.toBeNull();
    expect(out!.body).toContain("[[Your words, to be blended: I said yes to all three. We should have said not yet.]]");
    expect(findOpenQuestions(out!.body)).toEqual([]);
    expect(findUnblendedAnswers(out!.body)).toHaveLength(1);
  });

  it("keeps brackets in the answer from breaking the marker", () => {
    const [q] = findOpenQuestions(STORY);
    const out = insertVerbatimAnswer(STORY, q.key, "We [the board] said yes.");
    expect(findUnblendedAnswers(out!.body)[0].answer).toBe("We (the board) said yes.");
  });

  it("returns null when the question is no longer in the body", () => {
    expect(insertVerbatimAnswer("No questions here.", "MICHAEL:why?#0", "x")).toBeNull();
  });

  it("answers the second of two identical questions without touching the first", () => {
    const body = "A [MICHAEL: why?] B [MICHAEL: why?] C";
    const second = findOpenQuestions(body)[1];
    const out = insertVerbatimAnswer(body, second.key, "Because.");
    expect(out!.body).toBe("A [MICHAEL: why?] B [[Your words, to be blended: Because.]] C");
  });
});

describe("paragraphAt and replaceParagraph", () => {
  it("returns the blank-line paragraph around a position and swaps only it", () => {
    const body = "One.\n\nTwo has [[Your words, to be blended: x]] in it.\n\nThree.";
    const p = paragraphAt(body, body.indexOf("[["));
    expect(p.text).toBe("Two has [[Your words, to be blended: x]] in it.");
    expect(replaceParagraph(body, p, "Two, blended.")).toBe("One.\n\nTwo, blended.\n\nThree.");
  });
});

describe("cleanBlend", () => {
  it("strips fences and quotes and removes long dashes", () => {
    expect(cleanBlend("```\n\"We said yes " + LONG_DASH + " too fast.\"\n```")).toBe("We said yes, too fast.");
  });
});

describe("checkBlend", () => {
  const paragraph = "In 2019 we launched. [[Your words, to be blended: We said yes to 3 markets.]]";
  const answer = "We said yes to 3 markets.";

  it("accepts a blend that keeps every figure", () => {
    expect(checkBlend(paragraph, answer, "In 2019 we launched, and we said yes to 3 markets.")).toEqual({ ok: true });
  });

  it("refuses a blend that drops a figure", () => {
    expect(checkBlend(paragraph, answer, "We launched and said yes to 3 markets.").ok).toBe(false);
  });

  it("refuses a blend that adds a figure", () => {
    expect(checkBlend(paragraph, answer, "In 2019 we launched into 3 markets with 40 staff.").ok).toBe(false);
  });

  it("refuses an empty blend, a leftover marker or a new question", () => {
    expect(checkBlend(paragraph, answer, "").ok).toBe(false);
    expect(checkBlend(paragraph, answer, paragraph).ok).toBe(false);
    expect(checkBlend(paragraph, answer, "In 2019 we said yes to 3 markets. [MICHAEL: more?]").ok).toBe(false);
  });

  it("refuses a blend that runs far longer than the paragraph", () => {
    expect(checkBlend(paragraph, answer, `In 2019 we said yes to 3 markets. ${"More words. ".repeat(80)}`).ok).toBe(false);
  });
});

describe("approval lock", () => {
  it("counts open questions and unblended answers", () => {
    const body = "[MICHAEL: a?] [[Your words, to be blended: b]]";
    expect(openItemCount(body)).toBe(2);
  });

  it("explains why approval is locked, and is null when nothing is open", () => {
    expect(approvalLockReason(STORY)).toBe("Answer the 1 open question before approving.");
    expect(approvalLockReason("[MICHAEL: a?] [MICHAEL: b?]")).toBe("Answer the 2 open questions before approving.");
    expect(approvalLockReason("[[Your words, to be blended: b]]")).toBe("1 answer is still to be blended into the text. Blend it or undo it before approving.");
    expect(approvalLockReason("All clear.")).toBeNull();
  });
});

describe("heldForQuestionsMessage", () => {
  it("names the pieces a bulk approval held back", () => {
    expect(heldForQuestionsMessage([{ id: "p1", title: "Not Yet Is an Answer" }]))
      .toBe("Not approved, because a question in it is still open: \"Not Yet Is an Answer\". Open it to answer.");
    expect(heldForQuestionsMessage([{ id: "p1", title: "A" }, { id: "p2", title: null }]))
      .toBe("Not approved, because questions in them are still open: \"A\", \"Untitled\". Open them to answer.");
    expect(heldForQuestionsMessage([])).toBeNull();
  });
});
