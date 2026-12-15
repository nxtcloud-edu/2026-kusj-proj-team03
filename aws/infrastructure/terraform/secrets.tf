# Gemini API Key 보관함. 값은 Terraform에 넣지 않고 배포 후 CLI로 한 번 넣는다(상태 파일에 키가 남지 않게).
#   aws secretsmanager put-secret-value --secret-id <output gemini_secret_arn> --secret-string '{"GEMINI_API_KEY":"..."}'
resource "aws_secretsmanager_secret" "gemini" {
  name                    = "${local.name}/gemini-api-key"
  description             = "Google Gemini API key for the Gemini reading Lambda"
  recovery_window_in_days = 7
}

# CloudFront → EC2 요청에만 붙는 비밀 헤더 값(직접 접근 차단용).
# 이 값은 Terraform 상태 파일에 남으므로 상태 파일은 암호화된 S3 원격 상태로 관리한다.
resource "random_password" "origin_verify" {
  length  = 40
  special = false
}

# Values are initialized on EC2, never in Terraform state.
resource "aws_secretsmanager_secret" "worker" {
  name                    = "${local.name}/mysql-worker"
  recovery_window_in_days = 7
}
resource "aws_secretsmanager_secret" "app" {
  name                    = "${local.name}/mysql-app"
  recovery_window_in_days = 7
}
