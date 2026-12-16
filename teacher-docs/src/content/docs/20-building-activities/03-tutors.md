---
title: Building a tutor
description: The fields that make a tutor YAML file, what students see on the empty chat, built-in tools such as drawing on a whiteboard (with prompt advice for drawing tutors), and when reusable fragments are worth the effort.
sidebar:
  order: 3
audience: teacher
keywords: [tutor, tutor_instructions, instructions, fragments, fragment library, starter questions, exampleQuestions, greeting, tools, create_media, podcasts, random_number, built-in tools, board, whiteboard, drawing, diagram, highlight, zoom, full screen, YAML]
related:
  - 00-introduction/03-tutors-overview
  - 20-building-activities/02-available-llms
  - 20-building-activities/07-fragments
  - 20-building-activities/01-handling-yaml
  - 10-yaml-for-teachers/04-cli-validation
---

A tutor is one YAML file. At its core it needs three things: an id, an AI model, and your instructions, the free-text guidance that makes the tutor behave the way you want. Everything else is optional polish. This chapter walks through the fields using the sorting-algorithms sample tutor, a real, validated file you can copy from.

## The required fields

Five fields are required: `id`, `name`, `description`, an `llm` block with a `model`, and `prompt.tutor_instructions`. Here they are with the values from the sample tutor:

```yaml
id: ts-sorting-algorithms
name: "Tutor für Sortieralgorithmen (Bubble & Selection Sort)"
description: |
  Ich helfe dir, Bubble Sort und Selection Sort in TypeScript zu verstehen ...

llm:
  model: openai/gpt-6-luna
  provider: OpenRouter
  reasoning: medium

prompt:
  tutor_instructions: |
    You are a tutor for 16-year-old students at a vocational college. ...
```

- **`id`** is a short machine name, such as `fractions-de`. Students never see it.
- **`name`** is the human-readable title of the tutor.
- **`description`** appears to students on the empty chat, below the greeting. Write it for them: say what the tutor helps with, in the language your class speaks.
- **`llm.model`** names the AI model. An optional `provider` chooses where it runs, and an optional `reasoning` level says how hard the model thinks before it answers. When you create a code for the tutor you can override all three without touching the file. The chapter on choosing an AI model covers the details.
- **`llm.imageInput`** (optional) decides whether students can attach photos to their messages. They can unless you set it to `false`. The model has to understand images.
- **`tutor_instructions`** is where your own guidance goes: free text that tells the tutor how to behave.

## Your instructions

The `tutor_instructions` field is free text in your own words: who the tutor is, what it teaches, how it should respond, and what it must not do. It's the tutor's whole prompt. When you reuse fragments, you place them with markers inside this same text, so your own wording and any shared pieces read in the order you arrange them.

For a one-off tutor, it's fine to put the whole prompt here and skip fragments entirely. The sample tutor uses its instructions for the class-specific parts: what the students already know (basic TypeScript, no classes or arrow functions yet), the learning goals of the unit, and didactic hints such as preferring tiny concrete arrays over abstract talk.

## What students notice on the empty chat

Two optional fields shape the screen students see before their first message:

- **`title`** replaces the default "How can I help you today?" greeting. Leave it out to keep the default.
- **`exampleQuestions`** adds clickable starter questions below the description. Each entry has a short `title` (the clickable label) and the full `question` text. Clicking a label puts the question into the chat input, and students can still edit it before sending.

```yaml
exampleQuestions:
  - title: "Wie funktioniert Bubble Sort?"
    question: "Kannst du mir Schritt für Schritt erklären, wie Bubble Sort ein Array sortiert?"
  - title: "Bubble vs. Selection Sort"
    question: "Was ist der Unterschied zwischen Bubble Sort und Selection Sort? Wann ist welcher besser?"
```

You can define any number of starter questions, but students see at most five. With more than five, a random selection of five appears on each page load, kept in the order you wrote them, so order them deliberately, for example from easy to hard.

## Built-in tools

A tutor can give its AI model access to built-in tools: small helpers that run on the Novedu server while the tutor chats. The model decides when to call a tool, the server runs it, and the model uses the result in its answer.

You opt in with a top-level `tools:` list. Without it, a tutor has no tools.

```yaml
tools:
  - random_number
```

The complete list of available tools:

| Tool            | What it does                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `random_number` | Returns a random whole number between `min` and `max` (both included), with true server-side randomness. |
| `board`         | Draws on a whiteboard next to the chat and changes the same drawing when the student follows up. The next section covers it.  |
| `create_media` | Turns a conversation into a podcast at the student's request. |

Why `random_number` matters: AI models are surprisingly bad at being random. Ask a model to "pick a random number" and it tends to produce the same few values in every session, so your students end up practising with the same exercises. The tool draws a genuinely random number instead, which gives every student varied practice problems.

Two rules to get right:

- **Validation checks the names.** A tool name that Novedu doesn't offer fails validation, so a typo can't slip through quietly.
- **Tell the tutor to use its tools.** Novedu never mentions the tools in the prompt for you, and validation warns you when your instructions never name a tool you added. Say it in your `tutor_instructions`, for example: "When the student asks for a practice problem, use the random_number tool to pick the values. Don't invent the numbers yourself."

## Offering a podcast

Give your tutor the `create_media` tool and tell it when to use it. For example, this tutor helps students review sorting.

```yaml
id: sorting-review
name: Sorting review
description: Review sorting algorithms on the way home.
llm:
  model: openai/gpt-6-luna
  provider: OpenRouter
tools: [create_media]
prompt:
  tutor_instructions: |
    Help students understand sorting. Use create_media only when a student
    explicitly asks for a podcast. Direct status questions to My Media.
```

Ask each student to turn on **New chat (preview)** under **Settings → Chat** before opening the tutor. Look for the storage notice above the message box. Students can ask for one narrator or a dialogue. A request starts the recording without a second confirmation. The tutor can start a podcast but can't check its progress. Open **My Media** on the start page to follow it.

Five minutes is a target. Each script can contain up to 5,000 characters, including spaces and punctuation. Each Han character counts twice. Students can have two recordings in progress and use up to 10,000 characters over seven days. The school also has a monthly limit. Ask for a shorter version if a script is too long.

If a recording fails, select **Retry** in **My Media** to reuse the script, up to three times. Sending the chat request again can create a second recording. Deleting a recording doesn't restore the allowance.

## Drawing on the board

Some topics click faster with a picture than with words: a DHCP handshake, the parts of an IPv4 header, how a web app sits in a cloud network. The `board` tool gives a tutor a whiteboard next to the chat. The tutor draws while it explains, like a teacher at the blackboard, and when the student follows up it changes the same drawing instead of starting a new one.

### What students see on the board

- **Beside the chat on a laptop, above the chat on a phone.** The board appears with the tutor's first drawing. A tutor that never draws looks exactly like any other tutor.
- **One drawing that changes in place.** When a student asks "Can you highlight the broadcast?", the tutor marks that part with a yellow marker and fades the rest. When the student asks "And with a second server?", the tutor adds the server to the existing drawing. Students always see the latest state of the board; there is no history of earlier versions.
- **Zoom and full screen.** Students can zoom the drawing in and out with the − and + buttons in the board's corner, up to 200%, and the percentage between them brings back the whole drawing. The full-screen button shows the board over the whole screen, on laptops and phones alike. A zoom stays as the student set it when the tutor changes the drawing; a new highlight outside the visible part scrolls into view.
- **Zoom to the highlight on phones.** On a small screen the board zooms to the part the tutor highlights, so the labels stay readable. Students can switch to the whole board, open it full screen, or fold it away to a small bar.
- **A small marker in the chat.** Under each reply that changed the board, students see "Drew on the board" or "Changed the board". Selecting the marker opens the board if it is folded away.
- **The board stays with the conversation.** After a page reload, and when a student reopens an earlier conversation, the drawing comes back. "Start over" begins with an empty board.

Students only look at the board. They can't draw on it, move parts, or select parts of the drawing.

### Turning the board on

Add `board` to the tutor's `tools:` list and tell the tutor about it in `tutor_instructions`. Novedu never mentions the board in the prompt for you. This paragraph is a good starting point for any drawing tutor:

```yaml
tools:
  - board

prompt:
  tutor_instructions: |
    ...
    You have a whiteboard next to the chat (the `board` tool). Whenever a
    question is about structure, flow, dependencies or how parts work together,
    draw it on the board while you explain and refer to the drawing in your
    text. When the student asks a follow-up, change or extend the existing
    drawing instead of starting over.
```

The board is tested with GPT-6 Luna (`model: openai/gpt-6-luna` with `provider: OpenRouter`), and that is the model to use for a drawing tutor. Other models may be granted the tool, but how well they draw is untested.

### Topic hints make better drawings

The tutor decides what to draw. It doesn't need to be a perfect illustrator, but a few topic hints in your instructions make the drawings much clearer than the general paragraph alone. Tell the tutor how drawings in your subject should look, for example:

- "Draw protocols and handshakes (DHCP, the TCP handshake) as a sequence: one box per participant, one numbered arrow per message."
- "Draw a packet header with 32 bits per row, one box per field."
- "Draw each VNet as a group and each subnet as its own group inside the VNet. Put every server and database in its subnet."

**Hint the follow-ups too.** Think about what students will ask after the first drawing and say what the tutor should do then: "When the student asks where something happens, highlight it. When they ask 'what if there were two …', add it to the existing drawing. When something goes wrong, mark it with a red problem arrow." A hint in your instructions is the simplest way to improve a drawing; the board itself stays the same for every subject.

The networking sample tutor (`activities/examples/networking/network-board-tutor.yaml`) is a complete, validated file with the paragraph above and drawing hints for a networks unit.

### Testing a drawing tutor

A tutor evaluation can check that the tutor draws: list `board` under `required_tools` for a conversation. Each evaluated answer starts with an empty board, though, so an evaluation can't check follow-ups that change an existing drawing, such as "highlight the broadcast". Try those in the chat yourself before you share the tutor.

## Fragments: reusable pieces of prompt

A fragment is a named piece of prompt (a teaching style, a topic list, a safety policy) that lives in a separate fragment library file and can be pulled into many tutors. Write a rule once, reuse it everywhere, and fix it in one place when it needs a change.

Using fragments takes two steps inside `prompt`:

- **`fragment_files`** declares the libraries and gives each a short alias. The `url` is either a full `https://` link or a relative path, which is resolved next to your tutor file's own published location.
- **A marker** in `tutor_instructions` places each fragment where you want it: `{{fragment "alias.id" name="value"}}`. The part in quotes is the library alias and the fragment's id, split at the first dot. A fragment declares which values it needs; required ones must be supplied with the right type, and validation tells you exactly what's missing. An optional value can carry a default set by the library's author: leave the argument out to accept it, or supply your own to override it.

A fragment lands exactly where its marker sits, so your own wording and the shared pieces read in the order you arrange them in `tutor_instructions`. There is no priority number and no separate list to keep in sync.

Two things to know before you rely on a library:

- A fragment library is hosted like the tutor file itself: at a public web address, or as a file hosted in the app. Publishing works the same way for both.
- Validating a tutor also validates every fragment in every library it references, even fragments the tutor doesn't use. A broken template anywhere in the library fails the whole check, which is good news: a shared library that validates once is safe for everyone who uses it.

**When are fragments worth it?** When several activities should share the same wording: a school-wide safety policy, a Socratic teaching style, a language rule. Fragments aren't limited to tutors, either: the same library also works in quizzes, writing activities, and coding activities, and the chapter on reusable fragments shows how to write a library of your own. For a single tutor with instructions nobody else will reuse, plain `tutor_instructions` is simpler and just as good.

## The sample tutor, walked through

The sorting-algorithms tutor (`activities/examples/sorting-algorithms/sorting-tutor.yaml`) declares one shared library and places four fragments with markers at the top of its instructions, then adds its own text. Here it is, slightly shortened:

```yaml
prompt:
  fragment_files:
    - id: general_fragments
      url: "../shared/general-fragments.yaml"

  tutor_instructions: |
    {{fragment "general_fragments.socratic_tutor"}}

    {{fragment "general_fragments.topic_limits" allowed_topics=(array
      "Bubble Sort: idea, passes, comparisons, swaps"
      "Selection Sort: finding the minimum and swapping it to the front")}}

    {{fragment "general_fragments.language_policy" natural_language="German" code_language="English (TypeScript and p5.js terms)"}}

    {{fragment "general_fragments.teenager_safety"}}

    You are a tutor for 16-year-old students at a vocational college ...
```

Reading it top to bottom:

1. **One library, one alias.** The library sits in a sibling folder, so a relative `url` is enough; `general_fragments` is the alias every marker below refers to.
2. **`socratic_tutor`** needs no values: it's a fixed teaching style (hints and questions instead of ready-made solutions) placed with a bare marker.
3. **`topic_limits`** takes a list of allowed topics, written with `(array …)`, so the same fragment keeps a maths tutor on maths and this one on sorting. The full sample lists seven topics; the excerpt above shows two.
4. **`language_policy`** takes two text values: the tutor speaks German with the students but keeps code and technical terms in English.
5. **`teenager_safety`** is the shared safety net for teenage students, placed with a bare marker.

Below the markers, in the same `tutor_instructions` text, the tutor adds everything specific to this class: the students' prior knowledge, the learning goals, and how to guide them through visualising the algorithms. That split is the pattern to copy: shared behaviour in fragments, your class in the instructions.
