terraform {
  required_version = ">= 1.8.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "pulsedesk-ai"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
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

resource "aws_s3_bucket_public_access_block" "kb_artifacts" {
  bucket = aws_s3_bucket.kb_artifacts.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "kb_artifacts" {
  bucket = aws_s3_bucket.kb_artifacts.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "kb_artifacts_sse" {
  bucket = aws_s3_bucket.kb_artifacts.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "aws:kms"
    }
    bucket_key_enabled = true
  }
}

resource "aws_secretsmanager_secret" "runtime" {
  name                    = "pulsedesk/${var.environment}/runtime"
  recovery_window_in_days = 30
}
