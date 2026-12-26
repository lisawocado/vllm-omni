#!$HOME/.local/share/uv/tools/google-colab-cli/bin/python
"""Adopt the active server-side G4 Colab session into local colab-cli state as 'vlive'."""
from colab_cli.common import state
from colab_cli.state import SessionState

assignments = state.client.list_assignments()
assert assignments, "No active assignments found on Colab server!"
a = next((x for x in assignments if x.accelerator.value == "G4"), assignments[0])
s = SessionState(
    name="vlive",
    token=a.runtime_proxy_info.token,
    url=a.runtime_proxy_info.url,
    endpoint=a.endpoint,
    token_expires_at=a.runtime_proxy_info.expires_at(),
    variant=a.variant.name,
    accelerator=a.accelerator.value,
    machine_shape=a.machine_shape.name,
)
state.store.add(s)
print(f"Adopted [{s.name}] {s.endpoint} | Hardware: {s.accelerator} | URL: {s.url}")
