"""Kubernetes configuration is explicitly chosen, never loaded from user input."""
import os


def build_clients():
    from kubernetes import client, config
    mode = os.getenv("K8S_CONFIG_MODE", "incluster")
    if mode == "incluster":
        config.load_incluster_config()
    elif mode == "kubeconfig":
        # Local-only opt-in. Check `kubectl config current-context` first.
        config.load_kube_config()
    else:
        raise ValueError("K8S_CONFIG_MODE must be incluster or kubeconfig")
    return client.CoreV1Api(), client.AppsV1Api()
