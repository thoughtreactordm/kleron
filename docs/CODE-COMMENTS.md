# Code comments

Why the Code Comments rule in `AGENTS.md` says what it does, and how strong the evidence is. The rule itself lives there; this page does not repeat it. Evidence last checked 27 December 2026.

## In short

- **Wrong comments are the main risk.** Several independent studies found that false or mismatched comments and docs make language models do worse.
- **Fewer comments is not the goal.** Removing them saves some tokens in some tests, but does not reliably change whether an agent succeeds.
- **So check a comment before you rely on it**, and fix it in the same change as the code.

## In practice

A comment is a claim about the code. Before relying on one, compare it with what the code does. When they disagree, don't assume either is right: look at the callers, tests and history, then fix the wrong one.

These were found while applying the rule to Kleron:

| The comment said                                   | The code did               |
| -------------------------------------------------- | -------------------------- |
| A click on the right 20% toggles the preview       | It uses 25%                |
| A second prompt "waits it out"                     | It returns `false` at once |
| A version "MUST stay equal" to one in a named file | That file no longer exists |

Keep a comment that explains something the code can't show:

```ts
// Windows keeps the file locked briefly after exit, so retry before reporting a failure.
```

Drop one that repeats the code:

```ts
// Set the title
setTitle(title)
```

## What the research says

### Wrong comments and docs hurt: several studies agree

| Finding                                                                                                                                                           | Tested on                                                                                | Source                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| False claims written into documentation cut the pass rate by 10–28% (relative)                                                                                    | Three coding agents, all on GPT-5.4-mini, using tasks they had solved in every clean run | Lyu et al. [1], preprint                 |
| False comments cut accuracy by about 24% (relative) on average, or 15% with step-by-step reasoning                                                                | 17 models predicting what code outputs                                                   | Lam et al. [2], NeurIPS 2025             |
| Comments and docstrings from an unrelated function cut unit-test success from 44.7% to 22.1% (GPT-3.5) and from 78.5% to 68.1% (GPT-4), compared with no comments | 164 small Python problems                                                                | Macke and Doyle [3], NAACL Findings 2024 |
| Comments written for a different problem cut pass rates by about 21 percentage points. Comments from a stronger model's correct solution raised them by about 17  | Four smaller models on short coding problems                                             | Pan et al. [4], EMNLP Findings 2026      |
| Outdated comments pull completions towards the old implementation, which looks plausible but fails where the code changed                                         | Code completion. We read only the abstract                                               | Xia et al. [5], ASE 2026                 |
| Misleading comments can stop a model finding a bug it had already located                                                                                         | Ten models, Python and Java                                                              | Haroon et al. [6], ICST 2026             |

These cover different tasks, models and research groups, which is why we treat this as the best-supported point. Most use comments made wrong on purpose, so the sizes don't predict what an ordinary stale comment does. Only [1] tests agents working in real repositories, and it covers documentation in general: it gives no separate result for inline comments.

**Evidence the other way.** Misleading comments made no statistically significant difference when eight models checked short code samples for security flaws (Thornton [7], preprint). In [2], false comments even improved results on one task, predicting inputs, where models could take shortcuts.

### Commented-out code hurts: one study

Defective commented-out code raised the number of defects in AI completions by about 21–25% on average, and by 58% in the worst case. Telling the model to ignore it removed only 5–22% of defects in the one placement tested (Huang et al. [8], FSE 2026). This is the same research group as [5], so the two are not fully independent.

### Removing comments: little or mixed effect

| Finding                                                                                                                      | Tested on                                    | Source                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------- |
| 45% of tasks solved without comments, 46% with them, using about 11% fewer input tokens                                      | 100 Python tasks, GPT-4.1                    | Hrubec and Cito [9], ICPC 2026                                                  |
| Removal helped one model and hurt or did not help the other                                                                  | SWE-bench Verified, GPT-5-mini and GPT-5.2   | Eicher and Irgolič [10], NeurIPS 2026 workshop, and their earlier write-up [11] |
| No clear quality difference after deleting about 168,000 comment lines                                                       | One codebase, two tasks, 12 runs             | Aranda [12], blog post                                                          |
| No significant change in unit-test success with or without correct comments, though tests covered more of the code with them | 164 small Python problems, GPT-3.5 and GPT-4 | Macke and Doyle [3]                                                             |

### Checking comments before relying on them: one study

In [1], on runs that had failed because of false documentation:

- removing all the documentation fixed 25%
- telling the agent to distrust it fixed 39%
- checking documentation-based assumptions as the edit spread fixed 46%

This is why the rule asks for a check rather than a purge. It is a single preprint, and it doesn't report how many runs a plain retry would have fixed.

### Comments and bugs in human-written code: one study

In eight Apache Java projects, methods with out-of-date comments had about 1.5 times the odds of being tied to a bug-introducing commit within a week, falling to 1.14 over two weeks (Radmanesh et al. [13], preprint). This is an association, not proof of cause.

## What is our choice, not a finding

We found no study that tests these in a real repository:

- the 1–3 line limit
- the ban on dividers and card history
- preferring "why" over "what". The closest evidence, [4], found no reliable link between a comment's purpose and success
- putting bulk removals in their own PR. That comes from our own experience: the 0.29.3 diagnostics change removed about 9,300 comment lines, including security and platform warnings, and some had to be restored

## Sources

1. Z. Lyu et al. [Same Code, Different Behavior: A Controlled Mutation Study of Code–Documentation Inconsistency in Coding Agents](https://arxiv.org/abs/2612.33345). Preprint, December 2026.
2. M. H. Lam et al. [CodeCrash: Exposing LLM Fragility to Misleading Natural Language in Code Reasoning](https://arxiv.org/abs/2504.14119). NeurIPS 2025.
3. W. Macke and M. Doyle. [Testing the Effect of Code Documentation on Large Language Model Code Understanding](https://aclanthology.org/2024.findings-naacl.66). Findings of NAACL 2024.
4. D. Pan et al. [Talking to Itself While Coding: What Makes Comments Help Code Generation?](https://arxiv.org/abs/2609.09242) Findings of EMNLP 2026.
5. Z. Xia et al. [When Comments Mislead: An Empirical Study of Outdated Comments in LLM-Based Code Completion](https://doi.org/10.1145/3832783.3834359). ASE 2026.
6. S. Haroon et al. [Assessing the Impact of Code Changes on the Fault Localizability of Large Language Models](https://arxiv.org/abs/2504.04372). ICST 2026.
7. S. Thornton. [Can Adversarial Code Comments Fool AI Security Reviewers](https://arxiv.org/abs/2602.16741). Preprint, February 2026.
8. Y. Huang et al. [Comment Traps: How Defective Commented-out Code Augment Defects in AI-Assisted Code Generation](https://doi.org/10.1145/3797102). FSE 2026.
9. N. Hrubec and J. Cito. [Reducing Token Usage of State-in-Context Agents using Minification](https://doi.org/10.1145/3794763.3798174). ICPC 2026.
10. J. Eicher and R. F. Irgolič. [Code Comments as an Alignment Surface: Stigmergic Steering of Coding Agents](https://neurips.cc/virtual/2026/176319). NeurIPS 2026 workshop on Foundations of Agentic Systems Theory. We read only the abstract.
11. Antimemetics Institute. [Removing Comments from SWE-Bench Improves Agent Performance](https://antimemetics.institute/comment-ablation). Web article, February 2026.
12. R. Aranda. [I Deleted 168,000 Lines of Comments. My AI Agent Didn't Notice](https://openstation.blog/2026/10/13/i-deleted-168000-lines-of-comments-my-ai-agent-didnt-notice/). Blog post, October 2026.
13. S. Radmanesh et al. [Investigating the Impact of Code Comment Inconsistency on Bug Introducing](https://arxiv.org/abs/2409.10781). Preprint, September 2024.
