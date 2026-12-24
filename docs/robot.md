# Robot activity

Students make an AI agent succeed: the agent sits in a simulated four-wheel robot, and students give it instructions, an `AGENTS.md` and scripts. At the base they prepare files in a terminal and talk with the agent. On a mission they can only watch. Back at the base, Novedu checks the files the robot brought along.

This is an experiment. Everything lives in `lib/robot/` so that it can be removed again.

## Folders in `lib/robot/`

| Folder | What |
| --- | --- |
| `activity/` | The YAML schema with its validation, and the loader. Bundled by the CLI: no React, no database |
| `core/` | The physics (Rapier), the sensors, the shell command `robot` and the goal check. No React, no AI |
| `server/` | One step of the agent (`actions.ts`), its system prompt, the module's registry entry |
| `ui/` | The page: terminal with vim, conversation, map, the camera (three.js), and the session that runs the world and the agent's loop |
| `example/` | An activity to start from |

## Rules that must hold

- **The agent's loop runs in the browser**, because the shell and the world are there. `robotStep` does one model call per step. It re-checks the code each time, takes the model and its tools from the activity, bounds and rebuilds the conversation, and screens a new message together with `AGENTS.md` (youth protection, surface `coding`).
- **Nothing about a student is stored on the server.** Files, chat and the last path are in `localStorage`, per user and code. The activity is always anonymous. Only token usage is metered.
- **Results can be forged**, since the simulation runs on the student's computer. That is fine for practice, not for grades.
- **The teacher picks how the agent reaches the robot** (`robot_access`), because comparing the ways is a lesson of its own: `tools` lets the model call `drive`, `distance` and so on directly, `cli` gives its shell the command `robot`. Both run the same subcommands. What is off exists nowhere for the agent: the server offers no such tool, the shell does not know the command, the prompt does not mention it. `bash` always stays, the agent needs it for its files. The student's terminal always has `robot`, and with `tools` also the command `tools`, which prints the definitions the model gets.
- **The system prompt holds facts, never advice.** Working out how to solve a mission is the student's task. With `cli` it names the command `robot` and nothing of what it can do: the agent finds that out with `robot --help`, on every mission again, unless the student wrote it into `AGENTS.md`. A new subcommand (`lib/robot/core/commands.ts`) therefore needs no change of the prompt, and the tool definitions are made from the same words as `--help`.
- **Every subcommand answers as text and with `-o json`**, errors included, which then stand on stdout with exit code 1.
- **The map never shows obstacles.** Students find them with the robot: the map keeps a dot for every place where `robot distance` hit something, over missions, test drives and reloads, until they clear them.
- **The camera shows them, and nothing that is not there.** Only boxes and walls are solid, so everything else in `lib/robot/ui/camera.ts` that looks like an obstacle stands outside the walls. The whole scene is made in code; no picture is downloaded.
- **What the agent sees, the student sees.** Every picture appears in the chat. The agent gets its own pictures after the outputs of the step, as a user message, because a tool result cannot hold an image with every provider. It sees only the latest `MAX_PICTURES`; the browser sends no older ones. The chat keeps the latest 20.
- `gps`, `distance` and `photo` all start at the centre of the robot, so a reading is a point on the map with one sine and one cosine.
- **Files are never reset** when a mission ends, whatever the reason. Only the student resets them: Reset puts the disk back to its first state and deletes new files, the command `restore` rewrites the original files and keeps new ones.
- **One command of the agent ends after `MAX_COMMAND_SECONDS`.** Sensor messages reach the agent only between commands, so a script in an endless loop would otherwise use up the mission.
- **Every mission starts with a new conversation.** The agent gets the mission text, `AGENTS.md` and its files, nothing said before. The student still sees the old chat. After the mission the conversation goes on, so the student can ask what went wrong.
- Time on a mission is simulated time (`STEP_SECONDS` per step). The student can run it up to four times faster, but not while the model thinks: thinking always costs its real seconds, so a mission is equally hard at every speed. The world stands still while a picture is drawn, which takes seconds on a slow computer.

## Notes on the libraries

- **just-bash** collects stdout and stderr separately and returns them when the command line ends. The agent's commands therefore start with `exec 2>&1`, and `robot drive` reports a bump on stdout, so that the output stands in the order it happened; the terminal does the same. Inside a script (`bash x.sh`) errors still come after the normal output, and merging them there would put error texts into `$(…)`. Nothing can be shown while a command runs, and an aborted `exec` returns no output at all.
- A redirection into a file fails like in a real shell only for `EACCES`. Any other error thrown by the file system ends the whole command line. That is how a full disk behaves.
- Its awk ignores calls of unknown functions. `lib/robot/ui/shell-fixes.ts` makes them fail like in a real awk, and gives `python3` a normal "command not found".
- `BashShell` drops keys while a command runs. The terminal queues them, and splits pasted lines.
- `help` is a builtin that a custom command cannot replace. The terminal maps it to `robot-help`.
- `BashShell` of `@wterm/just-bash` always creates its own shell. The terminal replaces the private field `_bash`, so check that before a version bump.
- just-bash imports `node:zlib` even in its browser build. `next.config.ts` maps it to `lib/robot/ui/zlib-stub.ts`.
- Rapier's ground plane is x/z with y as the height. Map coordinates and compass headings are converted only in `lib/robot/core/robot.ts`.
- A graphics driver may draw garbage when a corner lies exactly beside the camera, as at 0,0. The camera therefore stands a hair off.
- The distance a car can turn in is the hard part: the radius at full steering is about 1.4 m, the base is 4 x 4 m.

## Known gaps

- Youth protection screens a turn only when it ends with a user message. A student who changes the page's code can put text into an earlier message or a command output, which reaches the model unscreened. The same is true for a picture: nothing checks that it comes from the simulated camera.
- The model of an activity has to read images. With one that does not, the step after a `robot photo` fails.
- Pictures are not files on the robot's disk.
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
- `package.json`: `just-bash`, `@wterm/dom`, `@wterm/just-bash`, `@dimforge/rapier3d-compat`, `three`, `@types/three`, `@replit/codemirror-vim`, `@codemirror/legacy-modes`, `fflate`
- `lib/file-name.unit.test.ts`, `tests/unit/server-action-gates.unit.test.ts`: the kind and the gate of `robotStep`
- `docs/codes.md`, `AGENTS.md`: a sentence about the robot, and this file

## Removing it

Delete the robot files in the app first; that deletes their codes too. A code left behind counts as an unknown code. Then delete `lib/robot/`, `activities/robot/` and this file, take `robot` out of `FILE_KINDS` and `CODE_MODULES`, fix what `npm run typecheck` reports, and go through the list above for the rest (the form option, `next.config.ts`, `package.json`, `ROBOT_SCHEMA_ERROR`, the docs). There is no database change to undo.
