# Test fixtures

`hey_jarvis_espeak.wav` is synthetic speech, not a recording of anyone: rule-based formant synthesis
from eSpeak NG 1.51 (voice `en`, 160 words a minute) saying "hey jarvis", a 0.3 s pause, then
"what time is it", with 1 s of silence either side, resampled to 16 kHz mono 16-bit. Made with:

```sh
espeak-ng -v en -s 160 -w a.wav "hey jarvis"
espeak-ng -v en -s 160 -w b.wav "what time is it"
# then resampled from 22 050 Hz to 16 000 Hz (linear interpolation) and joined
```

No recording of a real person's voice may be added here (see `CLAUDE.md`).
