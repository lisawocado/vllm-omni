#!/bin/bash
# Makes the spoken instructions once (espeak-ng, 16 kHz). The WAV files are part of the kit, no speech program is needed on the card.
cd "$(dirname "$0")/clips"
say() { espeak-ng -v en-us -s 150 -w /tmp/$1.wav "$2" && ffmpeg -v error -y -i /tmp/$1.wav -ar 16000 -ac 1 -af "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse" -sample_fmt s16 $1.wav; echo "$1|$2" >> list.txt; }
: > list.txt
for c in blue red green yellow; do say click_$c "Keep clicking the $c square every time it moves."; say now_$c "Now click the $c square instead."; done
i=0; for t in "a lighthouse keeper" "a baker and a goose" "a lost umbrella" "a train in the mountains" "a piano on a boat" "a snowman in July" "two foxes and a drum" "a clock that ran backwards"; do say story_$i "Stop clicking for now. Tell me a story about $t, in about eight sentences."; i=$((i+1)); done
say fresh "What is the capital of France? Answer in one short sentence."
say after_cancel "What colour is a ripe banana? Answer in one short sentence."
