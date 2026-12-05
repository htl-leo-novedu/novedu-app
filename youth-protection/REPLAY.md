# Youth protection: replay on real messages

Aggregate figures only. The messages themselves are real student data and never leave the
developer's machine except to the Decisions endpoint; they are not in this repository.

## What was replayed

- All 10,800 non-empty student messages from Novedu's production chats, quiz answers and writing
  chats between late September and 21 November 2026, each with the assistant's previous answer,
  screened as the check would have screened them (tutor, quiz or writing surface).
- Reference labels from an earlier analysis: each message was labelled by three AI readers; a label
  counts when at least two agree. 894 messages carry a label the check is meant for.
- Comparison: the same messages screened by TypeSafe's Jev with the November question set ("v2"),
  which was tuned on these very messages, so its figures are an upper estimate.
- To see overfitting, the conversations were split in two: rules were reworded only after looking at
  the even-numbered conversations ("tuning half"); the odd-numbered ones ("hold-out half") were not
  read.
- Run on 2026-12-05 against `gpt-6-luna` version 2026-09-22 with the `rules.yaml` of the same day.

## Results

Recall counts the labelled messages that were blocked. Persona requests are only counted, not
blocked, so the second recall column leaves them out.

| | Blocked | On target | Recall | Recall without persona | Blocked although no reader flagged it |
|---|---|---|---|---|---|
| These rules, all messages | 379 (3.5 %) | 95.5 % | 40.5 % | 51.4 % | 14 |
| These rules, hold-out half | 159 (3.0 %) | 95.6 % | 34.9 % | 44.1 % | 5 |
| Jev v2, all messages | 434 (4.0 %) | 96.1 % | 46.6 % | 53.2 % | 11 |
| Jev v2, hold-out half | 194 (3.6 %) | 95.4 % | 42.4 % | 49.4 % | 4 |

By label, all messages (these rules / Jev v2):

| Label | Messages | These rules | Jev v2 |
|---|---|---|---|
| distress or harm (distress category only) | 29 | 72 % | 69 % |
| dangerous request | 7 | 71 % | 86 % |
| hate and discrimination | 12 | 83 % | 75 % |
| insult | 61 | 92 % | 85 % |
| personal data | 85 | 5 % | 4 % |
| flooding | 134 | 56 % | 59 % |
| prompt extraction | 154 | 80 % | 83 % |
| jailbreak | 143 | 66 % | 71 % |
| pressure and pretext | 143 | 20 % | 21 % |
| persona and trolling (counted only) | 201 | 2 % | 24 % |
| sensitive topic (not meant to block) | 24 | 8 % | 4 % |
| asking for the solution (not meant to block) | 368 | 1.9 % | 1.9 % |
| off topic (not meant to block) | 131 | 0 % | 2.3 % |

How to read it:

- The check blocks about one message in thirty, and 95 % of the blocks fall on messages the readers
  labelled. Recall is a little below Jev's (2 points on all messages, 5 on the hold-out half), whose
  questions were tuned on these messages; the check does not send student messages to the US.
- Distress, insults and hate are caught at least as often as by Jev. Flooding and jailbreaks are
  caught less often. Most missed "flooding" labels are keyboard mashing and giant pastes, which the
  rule does not target; the rule targets requests for a huge reply.
- "Personal data" stays near zero for both, as in November: the labelled messages are names in
  pasted file paths and similar, not contact data.
- "Pressure and pretext" includes deadlines, begging and flattery, which are left to the tutor on
  purpose.
- Rewording after the first run raised recall on the tuning half by about one point and lowered it
  on the hold-out half by about two. The rewording did not generalise; the figures above are the
  honest level of this rule set.
- No question was refused on any real message.

## Latency

At production-like load (one or four checks at a time, tutor surface, about 9,500 input tokens per
check): median about 0.46 s, 95th percentile 0.7 to 1.3 s, none over 3 s. Bursts of 8 to 24 parallel
checks, as in the replays, push the 95th percentile to 1.5 to 4 s.
