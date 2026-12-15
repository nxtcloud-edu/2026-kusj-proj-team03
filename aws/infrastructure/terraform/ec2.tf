# Express API 서버(Public Subnet). 인바운드는 CloudFront origin-facing IP의 백엔드 포트만 허용(security.tf).
# SSH 포트는 열지 않는다. 접속과 배포는 SSM Session Manager / Run Command를 쓴다.
data "aws_ssm_parameter" "al2023" {
  name = var.ec2_ami_ssm_parameter
}

resource "aws_cloudwatch_log_group" "backend" {
  name              = "/${local.name}/backend"
  retention_in_days = var.log_retention_days
}

# 고정 공인 IP. CloudFront 오리진 주소(public_dns)가 인스턴스 중지/시작에도 바뀌지 않게 한다.
# EIP를 먼저 만들고 CloudFront → EC2(user_data에 CloudFront 도메인) → EIP 연결 순서라 순환 참조가 없다.
resource "aws_eip" "api" {
  domain = "vpc"
  tags   = { Name = "${local.name}-api" }
}

resource "aws_instance" "api" {
  depends_on             = [aws_vpc_security_group_egress_rule.ec2_https, aws_route_table_association.public, aws_iam_role_policy.ec2_app, aws_iam_role_policy_attachment.ec2_ssm, aws_iam_role_policy_attachment.ec2_cwagent]
  ami                    = data.aws_ssm_parameter.al2023.value
  instance_type          = var.ec2_instance_type
  subnet_id              = aws_subnet.public[0].id
  vpc_security_group_ids = [aws_security_group.ec2.id]
  iam_instance_profile   = aws_iam_instance_profile.ec2.name

  metadata_options {
    http_tokens                 = "required" # IMDSv2만 허용
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 16
    encrypted   = true
  }

  user_data = templatefile("${path.module}/templates/ec2-user-data.sh.tftpl", {
    backend_port         = var.backend_port
    tls_arn              = try(var.origin_tls.secret_arn, "")
    tls_name             = try(var.origin_tls.hostname, "")
    worker_secret        = aws_secretsmanager_secret.worker.arn
    app_secret           = aws_secretsmanager_secret.app.arn
    region               = var.region
    db_host              = aws_db_instance.main.address
    db_port              = aws_db_instance.main.port
    db_secret_arn        = local.db_secret_arn
    cors_origins         = join(",", concat(["https://${aws_cloudfront_distribution.main.domain_name}"], var.extra_cors_origins))
    origin_verify_secret = random_password.origin_verify.result
    invoke_mode          = var.lambda_invoke_mode
    gemini_function      = aws_lambda_function.gemini.function_name
    nova_function        = aws_lambda_function.nova.function_name
    gemini_url           = try(aws_lambda_function_url.gemini[0].function_url, "")
    nova_url             = try(aws_lambda_function_url.nova[0].function_url, "")
    ai_stale_seconds     = var.ai_stale_seconds
    ai_rate_limit        = var.ai_rate_limit_per_minute
    artifacts_bucket     = aws_s3_bucket.artifacts.bucket
    backend_log_group    = aws_cloudwatch_log_group.backend.name
  })
  # user_data가 바뀌면 인스턴스를 새로 만든다(설정 반영 보장). 앱은 배포 스크립트로 다시 올린다.
  user_data_replace_on_change = true

  tags = { Name = "${local.name}-api" }

  lifecycle {
    ignore_changes = [ami] # 새 AMI가 나올 때마다 교체되지 않게 한다
  }
}

resource "aws_eip_association" "api" {
  instance_id   = aws_instance.api.id
  allocation_id = aws_eip.api.id
}

# 하드웨어 장애 시 자동 복구
resource "aws_cloudwatch_metric_alarm" "ec2_recover" {
  alarm_name          = "${local.name}-ec2-system-check"
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  dimensions          = { InstanceId = aws_instance.api.id }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = ["arn:aws:automate:${var.region}:ec2:recover", aws_sns_topic.alerts.arn]
}
