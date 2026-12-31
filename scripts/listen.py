"""After the run, on any processor: writes down what was really heard in the fresh conversations (heard.json for report.py).

    python listen.py RUN_DIR        needs transformers, torch and numpy
"""

import json
import sys
from pathlib import Path

import numpy as np
from report import sound


def main(run):
    from transformers import pipeline

    ears = pipeline("automatic-speech-recognition", model="openai/whisper-base.en", device="cpu")
    out = {}
    for block in sorted((Path(run) / "out").iterdir()):
        for name in ["fresh", *(p.name for p in block.glob("*-at-once"))]:
            pcm = sound(block / name / "heard.wav")
            if len(pcm) > 2400:
                at = np.arange(0, len(pcm), 1.5)  # 24 kHz to 16 kHz
                wave = np.interp(at, np.arange(len(pcm)), pcm).astype("float32") / 32768
                out[f"{block.name}/{name}"] = ears({"raw": wave, "sampling_rate": 16000})["text"].strip()
    (Path(run) / "heard.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main(sys.argv[1])
