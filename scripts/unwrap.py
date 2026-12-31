"""python unwrap.py code2wav.py: takes cosyvoice2's torch.compile wrapper off the speech encoder, with the project's own helper."""
import sys
from pathlib import Path

file = Path(sys.argv[1])
text = file.read_text()
line = "            self.decoder = Token2wav(str(model_path), float16=flow_fp16, n_timesteps=flow_steps)\n"
assert text.count(line) == 1
text = text.replace(line, line + "        from ..minicpmo_4_5.code2wav.token2wav import _undecorate_dynamo\n\n        _undecorate_dynamo(self.decoder.flow.encoder, \"forward_chunk\")\n")
compile(text, str(file), "exec")
file.write_text(text)
