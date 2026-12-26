import { describe, expect, it } from "vitest";
import { developerView } from "../lib/developer-mode.js";

describe("Developer mode", () => {
  it.each([
    "`wierd()`", "``a `wierd` b``", "`😀 wierd`", "getWierdValue", "WierdParser",
    "wierd_name", "API_WIERD", "$WIERD", "${WIERD}", "%WIERD%", "NODE_ENV=wierd",
    'PATH="/home/wierd folder"', '"/home/wierd folder/file.txt"', "PATH=wierd",
    "process.env.WIERD", "import.meta.env.WIERD", "dev+wierd@host.example",
    "https://example.com/wierd?a=1&b=2#hash", "www.wierd.example/page", "src/wierd.js",
    "./wierd.txt", "../wierd.ts", "/usr/local/wierd", "~/wierd", "C:\\wierd\\file.txt",
    "\\\\share\\wierd", "wierd.yaml",
  ])("protects %s but leaves both sides and punctuation intact", (token) => {
    const text = `Wierd 😀 ${token}, wierd.`;
    const view = developerView(text);
    expect(view.text).toBe(`Wierd 😀 ${" ".repeat(token.length)}, wierd.`);
    expect(view.text.length).toBe(text.length);
  });

  it.each([
    "$ echo wierd", "git commit -m 'wierd'", "npm run wierd", "pnpm add wierd",
    "sudo docker run wierd", "python3 -m wierd", "user@box:~$ echo wierd", "PS C:\\dev> echo wierd",
  ])("protects a terminal command on its own line: %s", (command) => {
    const text = `Go home.\r\n  ${command}\r\nMake this wierd.`;
    expect(developerView(text).text).toBe(`Go home.\r\n${" ".repeat(command.length + 2)}\r\nMake this wierd.`);
  });

  it("handles longer fences, shorter nested runs, tilde fences and unfinished blocks", () => {
    const input = "First\n````js\n```\nwrong\n````\nSecond\n  ~~~\nwrong\n  ~~~\nThird\n```\nwrong";
    expect(developerView(input).text.split("\n").map((line) => line.trim()).filter(Boolean))
      .toEqual(["First", "Second", "Third"]);
  });

  it("preserves visible link and image text, escaped delimiters and references", () => {
    const input = 'Read [wierd docs](path(a)/b\\) "title") and ![wierd photo](image.png) or [wierd][id].\n[id]: secret';
    const view = developerView(input);
    expect(view.text.replace(/\s+/g, " ").trim()).toBe("Read wierd docs and wierd photo or wierd .");
    expect(view.text.indexOf("photo")).toBe(input.indexOf("photo"));
  });

  it("rejects crossing replacements, advice and adjacent insertions", () => {
    const view = developerView("See `bad` dog.");
    const allows = (startIndex, endIndex) => view.allows({ startIndex, endIndex });
    expect(allows(4, 4)).toBe(false);
    expect(allows(9, 9)).toBe(false);
    expect(allows(6, 6)).toBe(false);
    expect(allows(0, 13)).toBe(false);
    expect(allows(3, 10)).toBe(false);
    expect(allows(10, 13)).toBe(true);
    expect(allows(13, 13)).toBe(true);
  });

  it("leaves unmatched backticks and plain prose alone", () => {
    const text = "This is wierd.\nMake this clear.\nThe ` mark starts code. _Wierd_ and __wierd__.\n\n[Still wierd]";
    expect(developerView(text).text).toBe(text);
  });
});
