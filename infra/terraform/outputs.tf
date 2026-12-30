output "ecs_cluster_arn" {
  description = "ARN of the PulseDesk ECS cluster"
  value       = aws_ecs_cluster.pulsedesk.arn
}

output "ecs_cluster_name" {
  description = "Name of the PulseDesk ECS cluster"
  value       = aws_ecs_cluster.pulsedesk.name
}

output "kb_artifacts_bucket_name" {
  description = "S3 bucket name for Knowledge Base artifacts"
  value       = aws_s3_bucket.kb_artifacts.bucket
}

output "kb_artifacts_bucket_arn" {
  description = "S3 bucket ARN for Knowledge Base artifacts"
  value       = aws_s3_bucket.kb_artifacts.arn
}

output "runtime_secret_arn" {
  description = "Secrets Manager ARN for PulseDesk runtime secrets"
  value       = aws_secretsmanager_secret.runtime.arn
}
