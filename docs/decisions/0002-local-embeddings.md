# 0002 — Embeddings run locally with bge-small-en-v1.5

Date: 2026-10-30. Status: accepted.

## Decision

Chunks and questions are embedded inside our own process with `Xenova/bge-small-en-v1.5` (384 numbers, quantized to 8 bits, run by transformers.js on the CPU). `Xenova/multilingual-e5-small` is the switch for bots that answer in languages other than English.

## Why

- Free at any volume, and client documents never leave our server.
- Measured on this machine: the model downloads and loads in about 7.5 s once, then embeds a question in about 7 ms.
- On the demo documents (`src/scripts/calibrate-embeddings.ts`), the right source scored 0.36–0.80 (median 0.61) for the 60 answerable eval questions. Unanswerable questions still found chunks at 0.36–0.73 (median 0.54), so similarity alone cannot tell "answerable" from "not". The minimum similarity is set to 0.35 to keep every answerable question; the platform rules make the model decline the rest.

## Consequences

- `embedding_model` is saved on every chunk. Changing the model means re-processing the documents (retry each source, or a re-embed job).
- multilingual-e5 scores on a different scale and is not calibrated yet: run the calibration script before switching.
- Similar-question grouping in the reports uses 0.8 similarity for bge-small; worth checking against real client questions.
