// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Version-consistency assertion (C#21): the version lives in four places
// (package.json, Cargo.toml, tauri.conf.json, CITATION.cff) and used to have
// no CI guard — a release bump could silently skip one of them. The CITATION
// entry also carried a "v" prefix the other three do not.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function versionOf(file: string, pattern: RegExp): string {
  const m = pattern.exec(readFileSync(`${root}/${file}`, 'utf-8'));
  if (!m) throw new Error(`No version match in ${file}`);
  return m[1];
}

describe('release metadata', () => {
  it('declares the same version in package.json, Cargo.toml, tauri.conf.json and CITATION.cff', () => {
    const pkg = versionOf('package.json', /"version":\s*"([^"]+)"/);
    const cargo = versionOf('src-tauri/Cargo.toml', /^version\s*=\s*"([^"]+)"/m);
    const conf = versionOf('src-tauri/tauri.conf.json', /"version":\s*"([^"]+)"/);
    const citation = versionOf('CITATION.cff', /^version:\s*"([^"]+)"/m);
    expect(cargo).toBe(pkg);
    expect(conf).toBe(pkg);
    // CFF wants a BARE version: no "v" prefix, matching the other three files.
    expect(citation).toBe(pkg);
  });

  // The four files above were only half the record: both lockfiles also carry a
  // version, and both had been left at 0.3.1 while everything else said 0.4.0.
  // A stale `Cargo.lock` is worse than cosmetic — `cargo build --locked` (the
  // flag a reproducible release wants) fails outright with "the lock file needs
  // to be updated", and `tauri build` silently rewrites the file instead, so the
  // committed lock was not the lock the installer was built from (review H1/M9).
  it('keeps both lockfiles on the declared version', () => {
    const pkg = versionOf('package.json', /"version":\s*"([^"]+)"/);

    const npmLock = JSON.parse(readFileSync(`${root}/package-lock.json`, 'utf-8')) as {
      version?: string;
      packages?: Record<string, { version?: string }>;
    };
    expect(npmLock.version, 'package-lock.json top-level version').toBe(pkg);
    expect(npmLock.packages?.['']?.version, 'package-lock.json packages[""].version').toBe(pkg);

    const cargoLock = readFileSync(`${root}/src-tauri/Cargo.lock`, 'utf-8');
    const entry = /\[\[package\]\]\nname = "cladeforge"\nversion = "([^"]+)"/.exec(cargoLock);
    expect(entry, 'no cladeforge [[package]] block in src-tauri/Cargo.lock').not.toBeNull();
    expect(entry![1], 'src-tauri/Cargo.lock cladeforge version').toBe(pkg);
  });
});
