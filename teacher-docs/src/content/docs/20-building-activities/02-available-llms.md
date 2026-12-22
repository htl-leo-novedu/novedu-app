---
title: Choosing an AI model for your activity
description: Set the model, the provider, and the thinking effort in an activity's llm block, and override the whole block per code without editing the YAML.
sidebar:
  order: 2
audience: teacher
keywords: [AI model, LLM, provider, OpenRouter, Azure Foundry, SCCH, llm block, model override, reasoning, thinking effort, cost]
related:
  - 30-sharing-activities/01-creating-codes
  - 30-sharing-activities/02-viewing-usage
  - 10-yaml-for-teachers/04-cli-validation
  - 50-develop-and-evaluate/03-azure-models-with-a-budget
---

Every activity tells Novedu which AI model should run it. You set that in the `llm:` block of the activity's YAML file. The block has three fields: a required `model`, an optional `provider`, and an optional `reasoning` level.

```yaml
llm:
  model: openai/gpt-6-luna
```

That's the smallest block that works. The same block works in tutors, quizzes, writing activities, and coding activities.

## The providers

The provider decides where the AI runs. There are two main choices:

- **OpenRouter**: the default. If you leave out `provider`, your activity runs there. OpenRouter is a gateway that reaches models from many different vendors through a single account. With this provider, `model` is OpenRouter's own id for the model, always a vendor name and a model name with a slash between them, for example `openai/gpt-6-luna`. On app.novedu.at and dev.novedu.at, OpenRouter forwards every request to GPT models on Azure and processes your students' messages only in the EU.
- **Azure Foundry**: runs the activity directly on an Azure deployment your school has set up. With this provider, `model` names the Azure deployment, for example `gpt-6-luna`, not OpenRouter's id.

You can write the provider out, which makes the file easier to read:

```yaml
llm:
  model: openai/gpt-6-luna
  provider: OpenRouter
```

An activity that runs directly on Azure looks like this:

```yaml
llm:
  model: gpt-6-luna
  provider: Azure Foundry
```

Write the provider name exactly as it appears here, capital letters included. Novedu accepts `OpenRouter`, `Azure Foundry`, and `SCCH`; anything else is rejected when you save.

Each school decides which providers its Novedu offers. If an activity or a code asks for one that isn't set up, Novedu tells you in plain words that the provider isn't configured on this server when you try to save it. On app.novedu.at and dev.novedu.at, OpenRouter is set up and Azure Foundry isn't.

A school can also limit which OpenRouter models its server accepts. On app.novedu.at and dev.novedu.at, that list holds a few GPT models. A model outside the list fails when a student starts working, in the same way a wrong model name does.

You may find `provider: SCCH` in older activities. SCCH is an Austrian LLM hosting service that Novedu used in the past. Novedu still accepts the name, so such an activity keeps working wherever the server still offers SCCH. The same goes for an older activity that names the model `RedHatAI/gemma-4-31B-it-FP8-Dynamic` and no provider: Novedu runs it on SCCH. For a new activity, use OpenRouter.

## What each provider costs

**Every AI model is billed per use**: what runs on Azure Foundry is charged to an Azure subscription, and what runs through OpenRouter is charged either to an OpenRouter account or, as on app.novedu.at and dev.novedu.at, to the Azure subscription behind it. On app.novedu.at and dev.novedu.at, OpenRouter also enforces one budget for everyone, and once that budget is used up, every further request fails until the next budget period starts.

Every student message, every answer the model writes, and every bit of thinking it does on the way there is charged. A single busy lesson can cost real money, and a model set to think hard can cost several times what the same lesson costs at a lower effort.

So keep costs in view:

- Pick the smallest model that does the job well. A larger model is worth it when the smaller one keeps getting a subject wrong.
- Set the thinking effort deliberately and start low.
- Watch what an activity actually uses on the code's usage page before you hand it to a big class.

## How hard the model thinks

Some models can spend extra effort working an answer out before they write it. The optional `reasoning` field says how much of that effort you want:

```yaml
llm:
  model: gpt-5.6-terra
  provider: Azure Foundry
  reasoning: low
```

The levels, in rising order of effort, are `none`, `minimal`, `low`, `medium`, `high`, and `xhigh`. They mean the same thing on every provider. More effort means the model writes more thinking before its answer, which makes students wait longer, counts towards the activity's usage, and costs more. A low level is a good starting point for a classroom activity, and a higher one is worth trying when the AI keeps getting a tricky subject wrong.

When a model writes its thinking out, you see that thinking appear in the chat while the answer is being prepared. Students never see it, on any provider, and it isn't kept in the conversation afterwards: it is a live view for teachers only.

Leave `reasoning` out and the model decides for itself. There is no level Novedu fills in behind your back: the setting is simply not sent, and the model uses its own default.

`none` is the one level that isn't just "think less". It switches thinking off completely, so the model answers straight away. Leaving the field out and setting `none` are two different things: left out, a thinking model keeps thinking at its own default; set to `none`, it stops. If a model feels slow for a simple task, `none` is what makes it quick.

## The same level means different things to different models

What a reasoning level actually does depends on the model you picked, and there are three behaviours you'll meet.

**Some models have a real range.** The gpt-5.x models on Azure think steadily longer as you go from `low` to `medium` to `xhigh`. On these models the level is a genuine dial, and it's also a cost dial.

**Some models only have an on/off switch.** They accept every level, but only `none` changes anything. Asking such a model for `high` instead of `low` gives you the identical answer, so the useful choice there is thinking on or thinking off, nothing in between.

**Some models refuse a level outright.** They answer with an error if you ask for a level they don't know, for example `minimal` or `high`. On Azure it varies per deployment: one gpt deployment refuses `minimal` while another is happy with it. Through OpenRouter it varies per model, because each vendor in the catalogue sets its own rules. A refused level doesn't show up when you save the file. It fails when a student starts working, in the same way a wrong model name does.

You can't tell from the app which of the three groups a model belongs to, so try the activity once yourself after you set a level. Send a question that needs real thought, check that an answer comes back at all, and see whether a higher level makes the answers better before you leave it there.

## Which model names can I use?

There is no fixed list to print here: the available models are set up by your school and change over time. Two good places to look:

- **The sample activities** your school shares (for example the ones under `activities/examples/` in the Novedu repository). They always name a model that works.
- **The quick picks on the create-code form.** When you create a code, the form offers a dropdown of quick picks, each a common provider and model, plus a level for the picks that name a reasoning model. Choose one and select **Apply** to see exactly how a provider and model id are written; a pick only works if your school's server has that provider set up and accepts that model.

For OpenRouter there is a third place: OpenRouter publishes its whole catalogue on its own website, and the id shown there is exactly what goes into `model`.

The `model` field is free text, so a typo isn't caught when you save the file. A wrong name only fails when a student starts chatting, so copy a model name from a working sample rather than typing it from memory.

If you validate your YAML with the Novedu CLI, keep the CLI current: an older copy doesn't know the newer provider names and rejects a file that uses one. Running it as `npx @novedu/cli@latest` fetches the current version instead of an old one from your computer's cache.

## Override the model per code, without editing the YAML

The `llm:` block is only the activity's default. When you create or edit a code (the short link you hand to a class), the form lets you override it for that one code. The YAML file stays untouched, so the same activity can run once on GPT-6 Luna and once on GPT-6.1 Sol, just by creating two codes.

A few things to know about the override:

- **Provider and model are both or nothing.** You set the two together, or neither. A half-filled pair is rejected when you save.
- **The reasoning level rides on top of them.** You can add a level to the pair, but you cannot set a level on its own; without a provider and a model, there is nothing for it to apply to.
- **The override replaces the whole block.** It doesn't merge with the activity file. If the file sets `reasoning: high` and your override leaves the level on "Provider default", the code runs without any level at all. Repeat the level in the override whenever you want to keep it.
- **Quick picks fill it for you.** The form offers a dropdown of common combinations. Choosing one changes nothing yet; select **Apply** and it fills the whole override: a pick for a reasoning model also sets its level, and a pick without a level puts the level back on "Provider default". The fields stay editable afterwards. **Clear** removes the override and returns the code to the activity's own `llm:` settings.
- **You can change it later.** Unlike the activity file, the override isn't frozen; edit the code any time to switch models or effort.
- **Only the AI settings change.** Everything else, such as the instructions and the anonymity setting, still comes from the YAML file. If your tutor lets students upload images, pick an override model that can read them.
