"""
Use the operating system's certificate store for HTTPS downloads (model files of EasyOCR / LaMa).
On Windows, antivirus or company networks often re-sign HTTPS; Python's own CA list then fails with
CERTIFICATE_VERIFY_FAILED while pip works — pip uses `truststore`. We do the same:
truststore package → the copy vendored inside pip (≥ 24.2) → certifi as a last resort.
"""
import ssl


def use_system_certificates():
    try:
        import truststore  # type: ignore

        truststore.inject_into_ssl()
        return "truststore"
    except Exception:
        pass
    try:
        from pip._vendor import truststore  # type: ignore

        truststore.inject_into_ssl()
        return "pip-truststore"
    except Exception:
        pass
    try:
        import certifi  # type: ignore

        ssl._create_default_https_context = lambda *a, **k: ssl.create_default_context(cafile=certifi.where())  # noqa: SLF001
        return "certifi"
    except Exception:
        return "default"
