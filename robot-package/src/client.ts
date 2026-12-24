// The functions of a Robot on top of the subcommands of `robot`, so that a script, the
// command and the tools of the model do the same. The transport decides which robot it is:
// the simulator, or the one in the Novedu page. Runs inside the robot's JavaScript engine
// too, so it may use nothing but the language itself.

import type { Robot } from "./api";

/** Runs a subcommand, or "sleep" or "stop", and answers its JSON. */
export type Transport = (name: string, args: string[]) => Promise<object>;

export function createRobot(send: Transport): Robot {
  const call = async <T>(name: string, ...args: string[]): Promise<T> => {
    const answer = (await send(name, args)) as { error?: string };
    if (answer.error !== undefined) throw new Error(`robot.${name}: ${answer.error}`);
    return answer as T;
  };
  /** Only what the script gave, so the defaults stay in one place. */
  const flags = (options: object = {}) =>
    Object.entries(options)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `--${name}=${value}`);
  const robot: Robot = {
    drive: (metres, options) => call("drive", String(metres), ...flags(options)),
    turn: (degrees) => call("turn", String(degrees)),
    stop: async () => {
      await call("stop");
    },
    gps: () => call("gps"),
    compass: async () => (await call<{ heading: number }>("compass")).heading,
    distance: (options) => call("distance", ...flags(options)),
    light: async (direction) => {
      await call("light", String(direction));
    },
    nfc: {
      read: async () => {
        const { code, error } = (await send("nfc", ["read"])) as { code?: string; error?: string };
        // The command fails without a tag; for a script that is an answer like any other.
        if (error === "no tag in reach") return null;
        if (code === undefined) throw new Error(`robot.nfc.read: ${error}`);
        return code;
      },
    },
    status: async () => {
      const { mission, secondsLeft } = await call<Awaited<ReturnType<Robot["status"]>>>("status");
      return { mission, secondsLeft };
    },
    sleep: async (seconds) => {
      await call("sleep", String(seconds));
    },
  };
  return helpful(robot, "robot");
}

/** A wrong name answers with the right ones: on the robot no editor warns beforehand. */
function helpful<T extends object>(target: T, path: string): T {
  return new Proxy(target, {
    get(object, name) {
      const value = Reflect.get(object, name);
      if (typeof value === "object" && value !== null)
        return helpful(value, `${path}.${String(name)}`);
      // `await` looks for `then`, JSON.stringify for `toJSON`.
      if (value !== undefined || typeof name === "symbol" || name === "then" || name === "toJSON") {
        return value;
      }
      const names = Object.keys(object).join(", ");
      throw new TypeError(`${path}.${name} does not exist. There is: ${names}`);
    },
  });
}
