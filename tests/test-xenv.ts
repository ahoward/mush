import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decryptEnvelope, loadVault } from "../extensions/xenv.ts";

// 1. Official xenv conformance vectors (v3, v4, v5)
const vectorsPath = path.join(os.homedir(), "gh/ahoward/xenv/recipes/vectors/vectors.json");
assert.ok(fs.existsSync(vectorsPath), `missing conformance vectors at ${vectorsPath}`);

const data = JSON.parse(fs.readFileSync(vectorsPath, "utf8")) as {
	passphrase: string;
	vectors: Array<{
		name: string;
		wire: string;
		expect: string;
		envelope: string;
		salt?: string;
		iter?: number;
		plaintext_b64?: string;
	}>;
};

let okCount = 0;
for (const v of data.vectors) {
	if (v.expect === "ok") {
		const got = decryptEnvelope(v.envelope, data.passphrase, v.salt, v.iter);
		const want = Buffer.from(v.plaintext_b64!, "base64");
		assert.ok(got.equals(want), `vector ${v.name} plaintext mismatch`);
		okCount++;
	} else {
		assert.throws(
			() => decryptEnvelope(v.envelope, data.passphrase, v.salt, v.iter),
			`vector ${v.name} should have been rejected`,
		);
		okCount++;
	}
}
console.log(`xenv vectors: ${okCount}/${data.vectors.length} PASS`);

// 2. Vault discovery & green / yellow / red state transitions
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mush-xenv-test-"));
fs.mkdirSync(path.join(tmpRoot, ".git"));
try {
	// none
	assert.equal(loadVault(tmpRoot, { env: {} }).level, "none");

	// Pick one real v5 vector from vectors.json
	const v5 = data.vectors.find((v) => v.wire === "v5" && v.expect === "ok")!;
	const expectedPlain = Buffer.from(v5.plaintext_b64!, "base64").toString("utf8");

	// sole env -> yellow when key unset
	const devDir = path.join(tmpRoot, "xenv", "envs", "development");
	fs.mkdirSync(devDir, { recursive: true });
	fs.writeFileSync(path.join(devDir, "SAMPLE_KEY.value.enc"), v5.envelope + "\n");

	const y1 = loadVault(tmpRoot, { env: {} });
	assert.equal(y1.level, "yellow");
	assert.equal(y1.envName, "development");
	assert.deepEqual(y1.keys, ["SAMPLE_KEY"]);

	// sole env -> red when wrong passphrase
	const r1 = loadVault(tmpRoot, { env: { XENV_KEY: "wrong-passphrase" } });
	assert.equal(r1.level, "red");

	// sole env -> green when right passphrase
	const g1 = loadVault(tmpRoot, { env: { XENV_KEY: data.passphrase } });
	assert.equal(g1.level, "green");
	assert.equal(g1.envName, "development");
	assert.equal(g1.values.SAMPLE_KEY, expectedPlain);

	// multi-env -> yellow when XENV_ENV unset
	const prodDir = path.join(tmpRoot, "xenv", "envs", "production");
	fs.mkdirSync(prodDir, { recursive: true });
	fs.writeFileSync(path.join(prodDir, "PROD_KEY.value.enc"), v5.envelope + "\n");

	const y2 = loadVault(tmpRoot, { env: { XENV_KEY: data.passphrase } });
	assert.equal(y2.level, "yellow");
	assert.deepEqual(y2.envs, ["development", "production"]);

	// multi-env -> green with explicitEnv
	const g2 = loadVault(tmpRoot, { explicitEnv: "production", env: { XENV_KEY_PRODUCTION: data.passphrase } });
	assert.equal(g2.level, "green");
	assert.equal(g2.envName, "production");
	assert.equal(g2.values.PROD_KEY, expectedPlain);

	console.log("xenv vault states (none/yellow/red/green): PASS");
} finally {
	fs.rmSync(tmpRoot, { recursive: true, force: true });
}
