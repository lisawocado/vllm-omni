"""python outside.py OUT [PY-SPY]: how busy is Code2Wav's main thread, seen from outside through /proc. Nothing is loaded into the server.

outside.csv: time, share of one processor used by the main thread, by all threads. With PY-SPY: once the main thread has
been busy for two seconds on its own, stacks.txt gets what it is doing, read without stopping it.
"""

import os
import subprocess
import sys
import time
from pathlib import Path

NAME, STEP, TICK = "EngineCoreProc_stage2", 0.5, os.sysconf("SC_CLK_TCK")


def find():
    for folder in Path("/proc").iterdir():
        if folder.name.isdigit() and int(folder.name) != os.getpid():
            try:
                if NAME in (folder / "cmdline").read_bytes().decode(errors="replace").split("\0")[0]:
                    return int(folder.name)
            except OSError:
                pass


def used(file):
    fields = file.read_text().rsplit(")", 1)[1].split()
    return (int(fields[11]) + int(fields[12])) / TICK


def main(out, spy=None):
    pid = last = None
    streak = 0
    with open(out / "outside.csv", "a", buffering=1) as table:
        while True:
            time.sleep(STEP)
            try:
                if pid is None:
                    pid, last = find(), None
                    if pid is None:
                        continue
                    table.write(f"# pid {pid}\n")
                proc, now = Path(f"/proc/{pid}"), time.time()
                here = (now, used(proc / "task" / str(pid) / "stat"), used(proc / "stat"))
            except OSError:
                pid = None
                continue
            if last:
                main_share, all_share = ((here[i] - last[i]) / (now - last[0]) for i in (1, 2))
                table.write(f"{now:.2f},{main_share:.2f},{all_share:.2f}\n")
                streak = streak + 1 if main_share > 0.8 else 0
                if spy and streak >= 4 and streak % 3 == 1:
                    done = subprocess.run([spy, "dump", "--nonblocking", "--pid", str(pid)], capture_output=True, text=True, timeout=20)
                    with open(out / "stacks.txt", "a") as stacks:
                        stacks.write(f"=== {now:.2f} {time.strftime('%H:%M:%S', time.gmtime(now))}, busy for {streak * STEP:.1f} s\n{done.stdout[:40000]}{done.stderr[:500]}\n")
            last = here


if __name__ == "__main__":
    main(Path(sys.argv[1]), *sys.argv[2:3])
