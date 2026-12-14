# 003: Data pipeline architecture: ingest → extract-signals → retag

Date: 2026, month not recorded. Recorded by Hermanito before the Web Factory handover; moved here from the root `decisions.md` on 2026-12-14.

## Context
Needed a reliable pipeline for processing gaming industry news at scale.

## Decision
Three-stage pipeline: (1) ingest raw articles, (2) extract signals via LLM, (3) retag entities. Each stage is an independent endpoint, callable by cron or manually.

## Alternatives considered
Single monolithic ingest + process job, stream processing.

## Rationale
Independent stages allow partial re-runs without full reprocessing. Retag can be re-run after entity resolution changes without re-ingesting. Easier to debug failures per stage.

## Consequences
Pipeline state must be tracked per article (ingested / signals-extracted / tagged). Failed stages are retryable independently.
