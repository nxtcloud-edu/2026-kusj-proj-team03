variables {
  lab_account_id = "123456789012"
  lab_iam_user   = "demo-student"
  origin_tls = {
    zone_id    = "ZTEST123"
    hostname   = "tarot-api.example.org"
    secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:tarot-tls-Ab1234"
  }
}
# AWS 계정 없이 계획(plan)만 시험한다: terraform test
# mock_provider는 실제 API를 부르지 않고 가짜 값을 돌려준다. 리소스 개수와 조건 분기를 확인하는 용도다.
mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b"] }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012", arn = "arn:aws:iam::123456789012:user/demo-student" }
  }
  mock_data "aws_ssm_parameter" {
    defaults = { value = "ami-0123456789abcdef0" }
  }
  mock_data "aws_ec2_managed_prefix_list" {
    defaults = { id = "pl-3b927c52" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      address            = "db.example.internal"
      port               = 3306
      master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!db-mock", kms_key_id = "", secret_status = "active" }]
    }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = { domain_name = "d111111abcdef8.cloudfront.net", arn = "arn:aws:cloudfront::123456789012:distribution/EMOCK" }
  }
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:us-east-1:123456789012:function:mock" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock-bucket" }
  }
  mock_resource "aws_eip" {
    defaults = { public_dns = "ec2-203-0-113-10.compute-1.amazonaws.com" }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:function/mock" }
  }
}

run "nat_gateway_default" {
  command = plan

  assert {
    condition     = length(aws_nat_gateway.main) == 1 && length(aws_instance.nat) == 0
    error_message = "기본값은 NAT Gateway 1개, NAT 인스턴스 없음이어야 한다"
  }
  assert {
    condition     = length(aws_eip.nat) == 1
    error_message = "NAT Gateway용 EIP 1개"
  }
  assert {
    condition     = alltrue([for r in aws_route.private_default : r.destination_cidr_block == "0.0.0.0/0"])
    error_message = "Private 서브넷 기본 경로"
  }
  assert {
    condition     = aws_db_instance.main.publicly_accessible == false && aws_db_instance.main.storage_encrypted
    error_message = "RDS는 비공개·암호화"
  }
  assert {
    condition     = length(aws_lambda_function_url.gemini) == 0
    error_message = "sdk 모드에서는 Function URL을 만들지 않는다"
  }
  assert {
    condition     = aws_lambda_function.gemini.timeout == 30 && aws_lambda_function.nova.timeout == 30
    error_message = "Lambda Timeout 30초"
  }
}

run "dedicated_private_workers" {
  command = plan

  assert {
    condition     = aws_vpc_security_group_egress_rule.ec2_https.to_port == 443 && aws_vpc_security_group_egress_rule.lambda_https.to_port == 443 && aws_vpc_security_group_egress_rule.lambda_mysql.to_port == 3306 && aws_vpc_security_group_egress_rule.ec2_mysql.to_port == 3306
    error_message = "Outbound traffic must be HTTPS or MySQL."
  }
  assert {
    condition     = length(aws_subnet.private) == 2 && aws_s3_bucket_public_access_block.frontend.restrict_public_buckets && aws_s3_bucket_public_access_block.artifacts.block_public_policy
    error_message = "Both buckets require private access and the workers need private subnets."
  }
  assert {
    condition     = aws_cloudfront_distribution.main.ordered_cache_behavior[0].viewer_protocol_policy == "https-only" && aws_db_instance.main.deletion_protection && aws_db_instance.main.manage_master_user_password
    error_message = "Viewer HTTPS, managed DB credentials and deletion protection are required."
  }
}

run "nat_instance_low_cost" {
  command = plan
  variables {
    nat_mode = "instance"
  }

  assert {
    condition     = length(aws_nat_gateway.main) == 0 && length(aws_eip.nat) == 0
    error_message = "instance 모드에서는 NAT Gateway를 만들지 않는다"
  }
  assert {
    condition     = length(aws_instance.nat) == 1 && aws_instance.nat[0].source_dest_check == false
    error_message = "NAT 인스턴스 1개, source_dest_check 꺼짐"
  }
  assert {
    condition     = length(aws_vpc_security_group_ingress_rule.nat_from_private) == 2
    error_message = "NAT 인스턴스는 Private 서브넷 2개에서만 받는다"
  }
  assert {
    condition     = alltrue([for r in aws_route.private_default : r.nat_gateway_id == null])
    error_message = "경로가 NAT Gateway를 가리키면 안 된다"
  }
}

run "function_url_mode_uses_iam_auth" {
  command = plan
  variables {
    lambda_invoke_mode = "url"
  }

  assert {
    condition     = aws_lambda_function_url.gemini[0].authorization_type == "AWS_IAM" && aws_lambda_function_url.nova[0].authorization_type == "AWS_IAM"
    error_message = "Function URL은 IAM 인증만 허용"
  }
}

run "rejects_unknown_nat_mode" {
  command = plan
  variables {
    nat_mode = "none"
  }
  expect_failures = [var.nat_mode]
}

run "production_blocks_plain_http" {
  command = plan
  variables {
    origin_tls = null
  }
  expect_failures = [aws_cloudfront_distribution.main]
}
