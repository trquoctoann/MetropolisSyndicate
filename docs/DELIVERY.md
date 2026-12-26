# Gemini delivery report template

After implementation and self-testing, write a report in English under `deliveries/NN-rK.md`. NN is the two-digit wave number and K is the revision starting at 1. The first submission is `deliveries/01-r1.md`. Use `01-r2.md` for its next revision and preserve the previous report. Add the final status line when submitting.

## Wave NN · Revision K

- Describe completed work, remaining scope and blockers.
- List changed files. Include the commit ID if available. Creating a Git repository is optional.
- Specify Node and tool versions, dependencies, configuration and commands for installation, type checking, tests and the example from the project root.
- Provide the seed, command sequence or sample data path and the results a reviewer should observe.
- Identify choices left open by the GDD, their impact and any known defects. For a resubmission, map each prior finding to the fix and its regression test.

| AC ID or additional check | File and test exercising the implementation | Self-test result | Notes or reason for skipping |
|---|---|---|---|
| Complete for this wave | | | |

Record totals for passes, failures and skips. Exclude the 16 reference checks from game test totals. Keep Gemini's self-test results separate from Codex's independent decision.

End with a standalone `READY_FOR_REVIEW` when complete or `BLOCKED` if intervention is required. Explain any blocker above the status line.
