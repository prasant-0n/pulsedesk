# Kubernetes Deployment Blueprint

Production manifests for `pulsedesk-api`, `pulsedesk-worker`, and `pulsedesk-web`:

- Liveness probe: `/api/v1/health/live`
- Readiness probe: `/api/v1/health/ready`
- PodDisruptionBudget (`minAvailable: 1`)
- HorizontalPodAutoscaler (`worker` scaled on BullMQ queue depth)
