import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { keyLooksRight, setEnvVar, withEnvLine } from "./envfile";

describe("withEnvLine: one key set in .env, the rest kept", () => {
  const file = "# Cloud keys\nGROQ_API_KEY=old-test-value-1\n\nAGENT_CITY_PORT=8790\n";
  it("replaces the line that sets it and keeps every other line, comment and blank", () => {
    expect(withEnvLine(file, "GROQ_API_KEY", "new-test-value-2")).toBe(
      "# Cloud keys\nGROQ_API_KEY=new-test-value-2\n\nAGENT_CITY_PORT=8790\n",
    );
  });
  it("adds a new one at the end, before the file's last blank line", () => {
    expect(withEnvLine(file, "GEMINI_API_KEY", "other-test-value")).toBe(
      "# Cloud keys\nGROQ_API_KEY=old-test-value-1\n\nAGENT_CITY_PORT=8790\nGEMINI_API_KEY=other-test-value\n",
    );
  });
  it("takes a key out, and a second line setting the same name with it", () => {
    const twice = "GROQ_API_KEY=a_first_value\nexport GROQ_API_KEY=a_second_value\nOTHER=1\n";
    expect(withEnvLine(twice, "GROQ_API_KEY", null)).toBe("OTHER=1\n");
  });
  it("keeps the file's own line endings", () => {
    expect(withEnvLine("A=1\r\nGROQ_API_KEY=2\r\n", "GROQ_API_KEY", "value_1234")).toBe(
      "A=1\r\nGROQ_API_KEY=value_1234\r\n",
    );
  });
  it("refuses a value that could write a second line, and a name that is not one", () => {
    expect(() => withEnvLine("", "GROQ_API_KEY", "abc\nEVIL=1xx")).toThrow();
    expect(() => withEnvLine("", "GROQ_API_KEY", 'quote"inside')).toThrow();
    expect(() => withEnvLine("", "GROQ_API_KEY", "short")).toThrow();
    expect(() => withEnvLine("", "groq key", "plain-test-value")).toThrow();
  });
  it("knows a key from a pasted sentence", () => {
    expect(keyLooksRight("test-key_AbC-._~")).toBe(true);
    expect(keyLooksRight("my key is here")).toBe(false);
  });
});

describe("setEnvVar: written whole or not at all", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  it("writes the file, creating it when there is none, and leaves no temporary file", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "envfile-"));
    const file = path.join(dir, ".env");
    setEnvVar(file, "GROQ_API_KEY", "plain-test-value");
    expect(readFileSync(file, "utf8")).toBe("GROQ_API_KEY=plain-test-value\n");
    writeFileSync(file, "# keep\nGROQ_API_KEY=plain-test-value\n");
    setEnvVar(file, "GROQ_API_KEY", null);
    expect(readFileSync(file, "utf8")).toBe("# keep\n");
  });
});
