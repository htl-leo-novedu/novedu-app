/** The robot's JavaScript engine as WebAssembly, loaded with the first script. */
export async function compileQuickJs(): Promise<WebAssembly.Module> {
  const response = await fetch(new URL("quickjs-wasi/quickjs.wasm", import.meta.url));
  if (!response.ok) throw new Error("the JavaScript engine could not be loaded");
  return WebAssembly.compile(await response.arrayBuffer());
}
