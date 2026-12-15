variable "lab_account_id" {
  description = "Expected AWS account for the classroom deployment"
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.lab_account_id))
    error_message = "Enter a 12-digit AWS account ID."
  }
}

variable "lab_iam_user" {
  description = "Expected classroom IAM user name"
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,19}$", var.lab_iam_user))
    error_message = "Use the assigned classroom IAM user name."
  }
}

variable "project" {
  type    = string
  default = "tarot-gg"
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  description = "배포 리전. Bedrock Nova를 쓸 수 있는 리전이어야 한다(docs/DEPLOYMENT.md의 모델 확인 명령 참고)."
  type        = string
  default     = "us-east-1"
  validation {
    condition     = var.region == "us-east-1"
    error_message = "This classroom project uses us-east-1 only."
  }
}

# ---------- 네트워크 출구(비용) ----------
variable "nat_mode" {
  description = <<-EOT
    Private Subnet(Lambda)의 인터넷 출구.
    gateway : NAT Gateway(관리형, 월 약 $33 + 공인 IP)
    instance: NAT 인스턴스(t3.nano 등, 월 약 $4 + 공인 IP). 직접 관리하는 단일 장애점이며, 인스턴스가 멈추면 Lambda의 외부 호출이 실패한다.
  EOT
  type        = string
  default     = "gateway"
  validation {
    condition     = contains(["gateway", "instance"], var.nat_mode)
    error_message = "nat_mode는 gateway 또는 instance여야 합니다."
  }
}

variable "nat_instance_type" {
  type    = string
  default = "t3.nano"
}

variable "nat_instance_ami_ssm_parameter" {
  description = "NAT 인스턴스 AMI. nat_instance_type의 CPU 아키텍처와 맞아야 한다(t3=x86_64, t4g=arm64)."
  type        = string
  default     = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

variable "vpc_cidr" {
  type    = string
  default = "10.30.0.0/16"
}

variable "single_nat_gateway" {
  description = "true면 NAT Gateway 1개(비용 절감, AZ 장애 시 Lambda 외부 통신 중단). false면 AZ마다 1개."
  type        = bool
  default     = true
}

# ---------- RDS ----------
variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_engine_version" {
  type    = string
  default = "8.4"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_deletion_protection" {
  type    = bool
  default = true
}

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

# ---------- EC2 ----------
variable "ec2_instance_type" {
  description = "Graviton(arm64) 인스턴스. x86을 쓰려면 ec2_ami_ssm_parameter도 x86_64로 바꾼다."
  type        = string
  default     = "t4g.micro"
}

variable "ec2_ami_ssm_parameter" {
  type    = string
  default = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

variable "backend_port" {
  type    = number
  default = 3000
}

# ---------- Lambda / AI ----------
variable "lambda_invoke_mode" {
  description = "sdk: 비동기 Invoke(기본, 권장) / url: IAM 인증 Function URL(강의 실습 방식)"
  type        = string
  default     = "sdk"
  validation {
    condition     = contains(["sdk", "url"], var.lambda_invoke_mode)
    error_message = "lambda_invoke_mode는 sdk 또는 url이어야 합니다."
  }
}

variable "gemini_model" {
  type    = string
  default = "gemini-3.1-flash-lite"
}

variable "bedrock_model_id" {
  description = "Nova 모델 ID 또는 추론 프로필 ID. 예) amazon.nova-lite-v1:0, us.amazon.nova-lite-v1:0"
  type        = string
  default     = "amazon.nova-lite-v1:0"
  validation {
    condition     = can(regex("^((us|global)[.])?amazon[.]nova[a-zA-Z0-9.:-]*$", var.bedrock_model_id))
    error_message = "Specify a Nova model ID or its US/global inference profile."
  }
}

variable "lambda_timeout_seconds" {
  type    = number
  default = 30
}

variable "lambda_reserved_concurrency" {
  description = "함수별 동시 실행 상한(비용 폭주 방지). -1이면 제한 없음. 새 계정은 계정 동시성 한도가 낮아 예약이 실패할 수 있으니 그때는 -1로 둔다."
  type        = number
  default     = 5
}

variable "ai_stale_seconds" {
  description = "pending/processing이 이 시간 넘게 멈추면 실패로 정리(Lambda Timeout보다 충분히 길게)"
  type        = number
  default     = 120
}

variable "ai_rate_limit_per_minute" {
  type    = number
  default = 10
}

variable "build_dir" {
  description = "scripts/package_lambdas.py가 만든 ZIP 위치"
  type        = string
  default     = "../../build"
}

# ---------- 프론트 / CDN ----------
variable "cloudfront_price_class" {
  description = "PriceClass_200은 한국·일본 엣지를 포함한다. PriceClass_100은 북미·유럽만."
  type        = string
  default     = "PriceClass_200"
}

variable "extra_cors_origins" {
  description = "CloudFront 도메인 외에 API를 직접 부를 출처(예: https://tarot.example.org). 운영에서는 비워 둔다."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for o in var.extra_cors_origins : can(regex("^https://[a-zA-Z0-9.-]+(:[0-9]+)?$", o))])
    error_message = "Only literal HTTPS origins are accepted."
  }
}

# ---------- 운영 ----------
variable "log_retention_days" {
  type    = number
  default = 14
}

variable "alarm_email" {
  description = "CloudWatch 경보와 예산 경고를 받을 이메일(비우면 구독 생략)"
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  description = "월 예산(USD). 0이면 예산 경고를 만들지 않는다."
  type        = number
  default     = 60
}
