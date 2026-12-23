# Robot activity

Students make an AI agent succeed: the agent sits in a simulated four-wheel robot, and students give it instructions, an `AGENTS.md` and scripts. At the base they prepare files in a terminal and talk with the agent. On a mission they can only watch. Back at the base, Novedu checks the files the robot brought along.

This is an experiment. Everything lives in `lib/robot/` so that it can be removed again.

## Folders in `lib/robot/`

| Folder | What |
| --- | --- |
| `activity/` | The YAML schema with its validation, and the loader. Bundled by the CLI: no React, no database |
| `core/` | The physics (Rapier), the sensors, the shell commands and the goal check. No React, no AI |
| `server/` | One step of the agent (`actions.ts`), its system prompt, the module's registry entry |
| `ui/` | The page: terminal with vim, conversation, map, and the session that runs the world and the agent's loop |
| `example/` | An activity to start from |

## Rules that must hold

- **The agent's loop runs in the browser**, because the shell and the world are there. `robotStep` does one model call per step. It re-checks the code each time, pins the model and the one tool `bash`, bounds and rebuilds the conversation, and screens a new message together with `AGENTS.md` (youth protection, surface `coding`).
- **Nothing about a student is stored on the server.** Files, chat and the last path are in `localStorage`, per user and code. The activity is always anonymous. Only token usage is metered.
- **Results can be forged**, since the simulation runs on the student's computer. That is fine for practice, not for grades.
- **The system prompt holds facts, never advice.** Working out how to solve a mission is the student's task. `help` in the terminal shows the same command descriptions the agent gets (`lib/robot/core/command-docs.ts`).
- **The map never shows obstacles.** Students find them with the robot: the map keeps a dot for every place where the command `distance` hit something, over missions, test drives and reloads, until they clear them.
- **Files are never reset** when a mission ends, whatever the reason.
- **One command of the agent ends after `MAX_COMMAND_SECONDS`.** Sensor messages reach the agent only between commands, so a script in an endless loop would otherwise use up the mission.
- Time on a mission is simulated time (`STEP_SECONDS` per step); it runs in real time and goes on while the model thinks.

## Notes on the libraries

- **just-bash** collects stdout and stderr separately and returns them when the command line ends. The agent's commands therefore start with `exec 2>&1`, and `drive` reports a bump on stdout, so that the output stands in the order it happened; the terminal does the same. Inside a script (`bash x.sh`) errors still come after the normal output, and merging them there would put error texts into `$(…)`. Nothing can be shown while a command runs, and an aborted `exec` returns no output at all.
- A redirection into a file fails like in a real shell only for `EACCES`. Any other error thrown by the file system ends the whole command line. That is how a full disk behaves.
- Its awk ignores calls of unknown functions. `lib/robot/ui/shell-fixes.ts` makes them fail like in a real awk, and gives `python3` a normal "command not found".
- `BashShell` drops keys while a command runs. The terminal queues them, and splits pasted lines.
- `help` is a builtin that a custom command cannot replace. The terminal maps it to `robot-help`.
- `BashShell` of `@wterm/just-bash` always creates its own shell. The terminal replaces the private field `_bash`, so check that before a version bump.
- just-bash imports `node:zlib` even in its browser build. `next.config.ts` maps it to `lib/robot/ui/zlib-stub.ts`.
- Rapier's ground plane is x/z with y as the height. Map coordinates and compass headings are converted only in `lib/robot/core/robot.ts`.
- The distance a car can turn in is the hard part: the radius at full steering is about 1.4 m, the base is 4 x 4 m.

## Known gaps

- Youth protection screens a turn only when it ends with a user message. A student who changes the page's code can put text into an earlier message or a command output, which reaches the model unscreened.
- Answers of the model are not streamed, one step arrives at once.
- Editing a file the page imports reloads it under `next dev` and ends a running mission.

## Hooks outside the folder

`lib/robot/hooks.unit.test.ts` fails when a file that is not named here imports from the folder.

- `lib/file-name.ts`: `robot` in `FILE_KINDS`
- `lib/code-modules/types.ts`: `robot` in `CODE_MODULES`, its labels and the `neutral` tone
- `lib/code-modules/registry.ts`: the registry entry
- `lib/file-validators.ts`: the validator and `readAnonymousFlag`
- `lib/prompt-fragments/parse.ts`, `lib/prompt-fragments/errors.ts`: `ROBOT_SCHEMA_ERROR`
- `lib/prompt-dump.ts`: `RobotPromptDump` and its dumper
- `lib/schema-gen/index.ts`: the schema entry, which generates `activities/robot/robot-yaml.schema.json`
- `lib/achievements/teacher.ts`: `robot` does not count for Full Toolkit
- `cli/src/commands/validate.ts`, `cli/src/format.ts`: `validate --kind robot`
- `app/[code]/page.tsx`: the student page
- `app/codes/_list/columns.tsx`, `app/files/columns.tsx`, `components/module-badge.tsx`: colour and icon
- `app/files/new/create-file-form.tsx`: the option in the form
- `next.config.ts`: the alias for `node:zlib`
- `package.json`: `just-bash`, `@wterm/dom`, `@wterm/just-bash`, `@dimforge/rapier3d-compat`, `@replit/codemirror-vim`, `@codemirror/legacy-modes`, `fflate`
- `lib/file-name.unit.test.ts`, `tests/unit/server-action-gates.unit.test.ts`: the kind and the gate of `robotStep`
- `docs/codes.md`, `AGENTS.md`: a sentence about the robot, and this file

## Removing it

Delete the robot files in the app first; that deletes their codes too. A code left behind counts as an unknown code. Then delete `lib/robot/`, `activities/robot/` and this file, take `robot` out of `FILE_KINDS` and `CODE_MODULES`, fix what `npm run typecheck` reports, and go through the list above for the rest (the form option, `next.config.ts`, `package.json`, `ROBOT_SCHEMA_ERROR`, the docs). There is no database change to undo.
