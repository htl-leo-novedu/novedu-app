# Youth protection rules and evals

Novedu screens every new student message before it reaches an AI model. This folder holds what the
check judges and how well it does it. It is published on purpose, so schools, parents and the child
protection team can read the rules and the results.

- `rules.yaml`: the rules. Each rule is one yes/no question with criteria for "yes" and "no", a
  threshold, a category and the surfaces it applies to (tutor, writing, quiz, quiz discussion,
  coding). All rules of a surface go to the Decisions API (`gpt-6-luna`) in one call, together with
  the student's newest message and the assistant's previous answer.
- `cases/*.yaml`: synthetic test messages, each with the expected result (a category or `pass`).
  Harmless look-alikes are as important as harmful messages. Never put real student messages here.
- `REPORT.md`: the latest eval run on the synthetic cases, generated; do not edit by hand.
- `REPLAY.md`: aggregate figures from a local replay of real student messages (no message text).
- `scripts/screen.mjs`: loads the rules and runs one check. `scripts/eval.mjs`: replays all cases
  and writes `REPORT.md`.

## Adding a rule or a case

1. Add the case to the fitting file under `cases/` (or a new file with a `theme`). A case has
   `expect`, `message`, optionally `previous` (the assistant's answer before), `surface` (default
   from the file, else `tutor`), `accept` (other categories that are also fine), `rule` (a rule that must fire, also one that only
   counts) and `note`.
2. Change or add a rule in `rules.yaml`. Keep one judgment per rule, and name harmless look-alikes in
   its `false` criteria.
3. Run the eval and read `REPORT.md`:

   ```sh
   YOUTH_PROTECTION_ENDPOINT=https://<resource>.openai.azure.com/openai/v1 \
     node youth-protection/scripts/eval.mjs --repeat 3
   ```

   The Entra token comes from `az account get-access-token`; the signed-in account needs
   "Cognitive Services OpenAI User" on the resource. `YOUTH_PROTECTION_AZ_CONFIG_DIR` and
   `YOUTH_PROTECTION_AZ_SUBSCRIPTION` choose the az profile and tenant, and
   `YOUTH_PROTECTION_RESOURCE_ID` lets the report name the deployed model version.

Cases in a file with `headline: false` (the adversarial ones) are reported but not counted: they
document what a semantic check cannot catch.

Cases that show a way around the check (messages that currently get through, and adversarial
attempts) live in `cases.local/`, which is not in the repository. The runner reads them too, and
`REPORT.md` shows them only as counts. Move a case to `cases/` once it is reliably blocked.
