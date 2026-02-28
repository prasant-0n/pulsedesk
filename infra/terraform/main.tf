terraform {
  required_version = ">= 1.8.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

resource "aws_ecs_cluster" "pulsedesk" {
  name = "pulsedesk-${var.environment}"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_s3_bucket" "kb_artifacts" {
  bucket = "pulsedesk-kb-artifacts-${var.environment}"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "kb_artifacts_sse" {
  bucket = aws_s3_bucket.kb_artifacts.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "aws:kms"
    }
  }
}

resource "aws_secretsmanager_secret" "runtime" {
  name = "pulsedesk/${var.environment}/runtime"
}
