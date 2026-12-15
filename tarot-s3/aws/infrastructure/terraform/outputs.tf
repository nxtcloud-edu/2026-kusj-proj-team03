output "region" {
  value = var.region
}

output "site_url" {
  description = "서비스 주소(HTTPS)"
  value       = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "cloudfront_distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "frontend_bucket" {
  value = aws_s3_bucket.frontend.bucket
}

output "artifacts_bucket" {
  value = aws_s3_bucket.artifacts.bucket
}

output "ec2_instance_id" {
  value = aws_instance.api.id
}

output "gemini_secret_arn" {
  description = "여기에 Gemini API Key를 넣는다(docs/DEPLOYMENT.md 4단계)"
  value       = aws_secretsmanager_secret.gemini.arn
}

output "db_secret_arn" {
  description = "RDS가 관리하는 마스터 사용자 비밀"
  value       = local.db_secret_arn
}

output "rds_endpoint" {
  value = aws_db_instance.main.address
}

output "gemini_function_name" {
  value = aws_lambda_function.gemini.function_name
}

output "nova_function_name" {
  value = aws_lambda_function.nova.function_name
}

output "backend_log_group" {
  value = aws_cloudwatch_log_group.backend.name
}
