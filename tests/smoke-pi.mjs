#!/usr/bin/env node
/* global console, process */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const piBin = join(repoRoot, "node_modules", ".bin", process.platform === "win32" ? "pi.cmd" : "pi");
const mode = process.argv[2] ?? "goal";
assert.ok(mode === "goal" || mode === "continuation", `Unknown smoke mode: ${mode}`);
const args = [
	"--no-session",
	"--no-extensions",
	"-e",
	join(repoRoot, "extensions/index.ts"),
	"-e",
	join(repoRoot, "tests/fixtures/print-provider.ts"),
	"--model",
	"goal-smoke/offline",
];
if (mode === "continuation") args.push("--goal-continuation", "--mode", "json");
args.push("-p", '/goal import "test plan.md" --yes --start');

const cwd = await mkdtemp(join(tmpdir(), "pi-goal-smoke-"));
try {
	const objective = mode === "goal" ? "Test the approved start" : "Test automatic continuation";
	await writeFile(join(cwd, "test plan.md"), `# Objective\n${objective}\n`);
	const { stdout, stderr, status, error } = spawnSync(piBin, args, {
		cwd,
		stdio: ["ignore", "pipe", "pipe"],
		encoding: "utf8",
		env: {
			...process.env,
			PI_OFFLINE: "1",
			PI_CODING_AGENT_DIR: join(cwd, "agent"),
			PI_CODING_AGENT_SESSION_DIR: join(cwd, "sessions"),
		},
		timeout: Number(process.env.PI_GOAL_SMOKE_TIMEOUT_MS ?? 30_000),
		maxBuffer: 8 * 1024 * 1024,
	});
	if (error) throw error;
	assert.equal(status, 0, stderr);
	assert.doesNotMatch(stderr, /failed to load extension|unknown command|\berror\b/i);
	if (mode === "goal") {
		assert.equal(stdout.trim(), "Approved start verified");
	} else {
		const replies = stdout
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line))
			.filter((event) => event.type === "message_end" && event.message.role === "assistant")
			.map((event) => event.message.content[0]?.text);
		assert.deepEqual(replies, ["Approved goal started", "Automatic continuation stopped"]);
	}
	console.log(
		`smoke:${mode} ok: verified ${mode === "goal" ? "a final print reply after completion" : "one start and one continuation in JSON mode"}`,
	);
} finally {
	await rm(cwd, { recursive: true, force: true });
}
