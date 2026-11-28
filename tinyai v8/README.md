# TinyAI

TinyAI is a fully local, offline browser language model experiment. It uses a tiny NumPy-trained transformer, a 3,000-token subword tokenizer, int8 browser weights, a lightweight symbolic reasoning layer for factual Wh-questions, a swappable personality layer currently configured as Terra Branford, a 12-message runtime conversation memory window, source-aware routing that prioritizes reasoning, memory, and Terra-style templates before transformer fallback, runtime attractor suppression for overlearned fallback phrases, a vocabulary-constrained invisible autonomy layer that lets Terra fill silence with coherent first-person movement/thought fragments, a Final Fantasy VI-inspired chat interface, and a local lore pipeline that can extract text from PDFs and fine-tune the model without using cloud APIs.

## Requirements

- Windows for the one-click `run.bat` launcher.
- Python 3 installed and available on `PATH` as `python`.
- NumPy installed. To install the only required Python package:

```bash
pip install -r requirements.txt
```

No other Python dependencies are required.

## How to run

Double-click:

```text
run.bat
```

The launcher will:

1. Open a visible **TinyAI Server** terminal window.
2. Start `server.py` on `http://localhost:8000/`.
3. Wait a few seconds for startup.
4. Open Mozilla Firefox to the TinyAI page, falling back to the default browser if Firefox is not found.

## Uploading PDFs

Open the TinyAI page and use the **Lore Archives** panel. Choose a PDF file and upload it. TinyAI stores the PDF locally, extracts clean text into `pdfs/extracted/`, and records the file in `pdfs/manifest.json`.

## Training on new lore

After uploading one or more PDFs, click the **⚗️ Train on Lore** button in the **Lore Archives** panel. The server starts a background fine-tune job, the UI shows training status/progress, and when training completes the page will prompt you to reload so the browser can fetch the updated `model.bin` weights.

## How to stop

Close the **TinyAI Server** terminal window that was opened by `run.bat`. The browser tab can also be closed normally.

## Offline behavior

TinyAI runs locally. The runtime uses local JavaScript, local model files, local PDFs, and the local Python server. It does not require internet access for chat, PDF ingestion, or fine-tuning.
