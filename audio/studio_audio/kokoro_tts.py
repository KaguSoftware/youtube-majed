"""Kokoro-82M wrapper: the stock voices (af_heart, bm_george, ...), a second engine beside Chatterbox.

Loaded on first use (most projects never pick a stock voice), always on the CPU: the model is
small enough to read faster than real time there, and that avoids MPS gaps. Weights and voice
files come from the pinned snapshot (pins.py), so nothing is fetched from `main`.

Kokoro has no exaggeration or temperature. Its only knob is speed, so energy 1-5 maps to a
slightly slower or faster read (config.KOKORO_SPEED). Its prosody does not depend on the seed;
a retake changes only fine detail, so a different energy is the way to change a line.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from pathlib import Path

import numpy as np
import torch

from . import config, pins
from .tts import Take, seed_everything, trim_silence

log = logging.getLogger("studio_audio.kokoro")

VOICE_NAME = re.compile(r"^[ab][fm]_[a-z]+$")  # a = American, b = British; f/m


def voice_file(name: str) -> Path:
    """The pinned .pt for a stock voice name such as af_heart."""
    if not VOICE_NAME.match(name):
        raise FileNotFoundError(f"unknown stock voice {name!r}")
    path = pins.snapshot("kokoro") / "voices" / f"{name}.pt"
    if not path.exists():
        raise FileNotFoundError(f"stock voice not found: {path}")
    return path


class Kokoro:
    engine = "kokoro"
    device = "cpu"
    sr = config.TTS_SR

    def __init__(self) -> None:
        self.model = None
        self._pipes: dict[str, object] = {}
        self._lock = threading.Lock()

    @property
    def revision(self) -> str:
        return pins.MODELS["kokoro"].revision

    def load(self) -> "Kokoro":
        if self.model is not None:
            return self
        from kokoro import KModel

        t0 = time.time()
        root = pins.snapshot("kokoro")
        repo = pins.MODELS["kokoro"].repo
        self.model = KModel(repo_id=repo, config=str(root / "config.json"), model=str(root / "kokoro-v1_0.pth")).to(self.device).eval()
        log.info("loaded kokoro on %s in %.1fs", self.device, time.time() - t0)
        return self

    def _pipe(self, lang: str):
        if lang not in self._pipes:
            from kokoro import KPipeline

            self._pipes[lang] = KPipeline(lang_code=lang, repo_id=pins.MODELS["kokoro"].repo, model=self.load().model)
        return self._pipes[lang]

    def settings(self, energy: int, overrides: dict | None = None) -> dict:
        if energy not in config.KOKORO_SPEED:
            raise ValueError(f"energy must be 1–5, got {energy}")
        s = {"speed": config.KOKORO_SPEED[energy]}
        if overrides and overrides.get("speed") is not None:
            s["speed"] = float(overrides["speed"])
        return s

    def synth(self, text: str, energy: int, seed: int, ref: Path, overrides: dict | None = None) -> Take:
        settings = self.settings(energy, overrides)
        with self._lock:
            pipe = self._pipe(Path(ref).stem[0])
            seed_everything(seed, self.device)
            t0 = time.time()
            with torch.inference_mode():
                chunks = [r.audio.numpy() for r in pipe(text, voice=str(ref), speed=settings["speed"]) if r.audio is not None]
            compute = time.time() - t0
        if not chunks:
            raise ValueError(f"kokoro produced no audio for {text!r}")
        wav = np.concatenate(chunks).astype(np.float32)
        return Take(trim_silence(wav, self.sr), self.sr, compute, settings)
