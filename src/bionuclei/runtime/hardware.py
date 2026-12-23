"""What this computer offers, and which device the runtime uses.

CPU is the default and fully supported path. An NVIDIA GPU is used only when PyTorch
was installed with CUDA and can see a working device. Nothing here needs CUDA,
cuDNN or GPU drivers. The BioNuclei engine supports "cpu" and "cuda". Apple GPUs
(MPS) are reported but not used, because the engine has not been tested on them.
"""
from __future__ import annotations

import os
import platform


def _ram_gib() -> float | None:
    try:
        if hasattr(os, "sysconf") and "SC_PHYS_PAGES" in os.sysconf_names:
            return round(os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") / 2**30, 1)
    except (ValueError, OSError):
        pass
    try:  # Windows and macOS fallbacks
        import psutil  # type: ignore
        return round(psutil.virtual_memory().total / 2**30, 1)
    except Exception:
        return None


def detect(preference: str = "auto") -> dict:
    """Describe the machine and choose a device. preference: auto, cpu or cuda."""
    info = {"cpu_cores": os.cpu_count(), "ram_gib": _ram_gib(), "platform": platform.system(),
            "machine": platform.machine(), "gpu": None, "mps_available": False, "torch": None}
    cuda = False
    try:
        import torch
        info["torch"] = torch.__version__
        cuda = bool(torch.cuda.is_available())
        if cuda:
            info["gpu"] = torch.cuda.get_device_name(0)
        mps = getattr(torch.backends, "mps", None)
        info["mps_available"] = bool(mps and mps.is_available())
    except Exception as exc:  # PyTorch missing or broken: CPU is still the answer
        info["torch_error"] = f"{type(exc).__name__}: {exc}"
    if preference == "cuda" and not cuda:
        raise SystemExit("--device cuda was asked for, but PyTorch sees no CUDA GPU on this computer.")
    info["device"] = "cuda" if (preference in ("auto", "cuda") and cuda) else "cpu"
    info["device_reason"] = ("NVIDIA GPU found" if info["device"] == "cuda"
                             else "CPU chosen" if preference == "cpu" else "no CUDA GPU, so the CPU")
    return info


def describe(info: dict) -> str:
    ram = f", {info['ram_gib']:g} GB RAM" if info.get("ram_gib") else ""
    if info["device"] == "cuda":
        return f"GPU ({info['gpu']}), {info['cpu_cores']} CPU cores{ram}"
    return f"CPU, {info['cpu_cores']} cores{ram}"
