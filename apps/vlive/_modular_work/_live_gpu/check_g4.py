import shutil
import subprocess
import sys

for cmd in [
    ["nvidia-smi"],
    ["free", "-h"],
    ["df", "-h", "/", "/content"],
    ["python3", "--version"],
]:
    r = subprocess.run(cmd, text=True, capture_output=True)
    print(f"=== {' '.join(cmd)} ===")
    print(r.stdout or r.stderr)
print("uv:", shutil.which("uv"))
print("Kernel Python:", sys.version)
