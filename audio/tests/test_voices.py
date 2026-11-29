"""Voice ids resolve to the right file and engine, without loading any model."""

import pytest

from studio_audio import config
from studio_audio.studio import Studio


@pytest.fixture(scope="module")
def studio():
    return Studio("original", "cpu")


def test_builtin_is_chatterbox(studio):
    path, _, tts, vid = studio._resolve(None)
    assert path.name == "conds.pt" and tts is studio.voice and vid == "builtin"


def test_stock_voice_is_kokoro(studio):
    path, sha, tts, vid = studio._resolve("kokoro:af_heart")
    assert path.name == "af_heart.pt" and tts is studio.kokoro and vid == "kokoro:af_heart" and len(sha) == 64
    assert tts.settings(1)["speed"] < tts.settings(3)["speed"] < tts.settings(5)["speed"]


def test_stock_voice_keys_differ_from_chatterbox(studio):
    _, sha, tts, _ = studio._resolve("kokoro:af_heart")
    s = tts.settings(3)
    assert studio._key("Hello.", s, 1, sha, tts) != studio._key("Hello.", s, 1, sha)


def test_bad_names_are_refused(studio):
    for bad in ("kokoro:../../etc", "kokoro:zz_nope", "clip:../x.wav", "clip:x.mp3"):
        with pytest.raises(FileNotFoundError):
            studio._resolve(bad)


def test_clip_in_voices_dir(studio):
    clips = sorted(config.VOICES_DIR.glob("*.wav"))
    if not clips:
        pytest.skip("no clip in assets/voices on this computer")
    path, _, tts, vid = studio._resolve(f"clip:{clips[0].name}")
    assert path == clips[0] and tts is studio.voice and vid == f"clip:{clips[0].name}"
    # a plain path inside assets/voices is recorded as the same clip id
    assert studio._resolve(str(clips[0]))[3] == vid
