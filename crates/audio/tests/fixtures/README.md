# Test fixtures

`tone-440hz-24k-mono.mp3` (about 2 KB) is half a second of a synthetic 440 Hz sine tone, made with
ffmpeg writing to a pipe, as Home Assistant's streamed speech is (so no Xing header and no ID3 tag):

```sh
ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=24000:duration=0.5" -ac 1 \
  -c:a libmp3lame -b:a 32k -map_metadata -1 -id3v2_version 0 -write_xing 0 \
  -f mp3 pipe:1 > tone-440hz-24k-mono.mp3
```

No recording of anyone's voice is kept in this repository.
