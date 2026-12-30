# AWS Terraform Blueprint

Provisioning topology for PulseDesk AI:

- VPC + Private Subnets + ALB + CloudFront + AWS WAF
- ECS Fargate (`pulsedesk-web`, `pulsedesk-api`, `pulsedesk-worker`)
- RDS PostgreSQL (Multi-AZ) + RDS Proxy + ElastiCache Redis + S3 + Secrets Manager
