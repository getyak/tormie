# Tormie Rust CLI Implementation Plan

> Verify each family through the command entry point and the existing API contract before moving it to the native release channel.

**Goal:** Provide an opt-in Rust CLI with original-preserving capture, resumable general imports and a compatibility route to the existing command families.

**Architecture:** A typed command parser calls the same account API. A transport validates origin, scope and exact workspace, with one client reused throughout a batch. The command registry exposes the machine-readable schemas and distinguishes native commands from compatibility commands.

**Tech stack:** Rust, clap, serde JSON and reqwest with Rustls.

**Spec:** [Rust CLI migration](../specs/2026-11-27-tormie-rust-cli-design.md).

## Work

- [x] Add command tests for missing authority, strict arguments, metadata and exact bytes through the actual binary.
- [x] Implement original-preserving native create, offline validation and batch previews. Use the existing /records API with scoped writes and replays.
- [x] Verify the ordinary note commands and route remaining command families to the existing client. Document channel differences and command discovery.
- [x] Verify partial failure, stable retry keys, workspace mismatch and unsupported arguments against isolated fixtures. Run cargo format, lint and tests, compare startup, and review before broader distribution.

The iOS importer compatibility check uses the LiveCore regression and the simulator app build.
