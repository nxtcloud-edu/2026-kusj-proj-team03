# AI Lambda 2개(Private Subnet). ZIP은 scripts/package_lambdas.py 로 미리 만든다.
locals {
  lambda_common_env = {
    DB_HOST       = aws_db_instance.main.address
    DB_PORT       = tostring(aws_db_instance.main.port)
    DB_NAME       = "tarotapp"
    DB_SECRET_ARN = aws_secretsmanager_secret.worker.arn
    DB_SSL        = "rds"
    AI_TIMEOUT_MS = tostring((var.lambda_timeout_seconds - 8) * 1000) # DB 갱신 시간을 남겨 둔다
  }
}

resource "aws_cloudwatch_log_group" "gemini" {
  name              = "/aws/lambda/${local.name}-gemini"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "nova" {
  name              = "/aws/lambda/${local.name}-nova"
  retention_in_days = var.log_retention_days
}

resource "aws_lambda_function" "gemini" {
  function_name                  = "${local.name}-gemini"
  role                           = aws_iam_role.gemini_lambda.arn
  runtime                        = "nodejs22.x"
  architectures                  = ["arm64"]
  handler                        = "index.handler"
  filename                       = "${var.build_dir}/gemini-lambda.zip"
  source_code_hash               = filebase64sha256("${var.build_dir}/gemini-lambda.zip")
  timeout                        = var.lambda_timeout_seconds
  memory_size                    = 256
  reserved_concurrent_executions = var.lambda_reserved_concurrency

  vpc_config {
    subnet_ids         = aws_subnet.private[*].id
    security_group_ids = [aws_security_group.lambda.id]
  }

  environment {
    variables = merge(local.lambda_common_env, {
      GEMINI_MODEL      = var.gemini_model
      GEMINI_SECRET_ARN = aws_secretsmanager_secret.gemini.arn
    })
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.gemini.name
  }

  depends_on = [aws_iam_role_policy_attachment.gemini_vpc, aws_cloudwatch_log_group.gemini]
}

# pymysql + RDS CA 번들을 담은 Layer
resource "aws_lambda_layer_version" "pymysql" {
  layer_name               = "${local.name}-pymysql"
  filename                 = "${var.build_dir}/pymysql-layer.zip"
  source_code_hash         = filebase64sha256("${var.build_dir}/pymysql-layer.zip")
  compatible_runtimes      = ["python3.13"]
  compatible_architectures = ["arm64", "x86_64"]
  description              = "PyMySQL (pure Python) + Amazon RDS CA bundle"
}

resource "aws_lambda_function" "nova" {
  function_name                  = "${local.name}-nova"
  role                           = aws_iam_role.nova_lambda.arn
  runtime                        = "python3.13"
  architectures                  = ["arm64"]
  handler                        = "lambda_function.lambda_handler"
  filename                       = "${var.build_dir}/bedrock-lambda.zip"
  source_code_hash               = filebase64sha256("${var.build_dir}/bedrock-lambda.zip")
  layers                         = [aws_lambda_layer_version.pymysql.arn]
  timeout                        = var.lambda_timeout_seconds
  memory_size                    = 256
  reserved_concurrent_executions = var.lambda_reserved_concurrency

  vpc_config {
    subnet_ids         = aws_subnet.private[*].id
    security_group_ids = [aws_security_group.lambda.id]
  }

  environment {
    variables = merge(local.lambda_common_env, {
      BEDROCK_MODEL_ID = var.bedrock_model_id
      BEDROCK_REGION   = var.region
      DB_SSL_CA        = "/opt/python/global-bundle.pem"
    })
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.nova.name
  }

  depends_on = [aws_iam_role_policy_attachment.nova_vpc, aws_cloudwatch_log_group.nova]
}

# 비동기 호출 실패 시 자동 재시도 끔: 실패는 Lambda가 failed로 기록하고 사용자가 다시 요청한다(중복 실행 방지).
resource "aws_lambda_function_event_invoke_config" "gemini" {
  function_name                = aws_lambda_function.gemini.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 300
}

resource "aws_lambda_function_event_invoke_config" "nova" {
  function_name                = aws_lambda_function.nova.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 300
}

# Function URL 방식(강의 실습과 같은 구조). 운영에서도 공개(NONE) 대신 IAM 인증만 허용한다.
resource "aws_lambda_function_url" "gemini" {
  count              = var.lambda_invoke_mode == "url" ? 1 : 0
  function_name      = aws_lambda_function.gemini.function_name
  authorization_type = "AWS_IAM"
}

resource "aws_lambda_function_url" "nova" {
  count              = var.lambda_invoke_mode == "url" ? 1 : 0
  function_name      = aws_lambda_function.nova.function_name
  authorization_type = "AWS_IAM"
}
