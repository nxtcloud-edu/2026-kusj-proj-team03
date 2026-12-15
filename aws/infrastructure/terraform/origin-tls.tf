variable "origin_tls" {
  description = "Public Route 53 zone, unused DNS name, Secrets Manager ARN with cert and key PEM strings"
  type = object({
    zone_id    = string
    hostname   = string
    secret_arn = string
  })
  default = null
  validation {
    condition = var.origin_tls == null ? true : (
      can(regex("^[a-z0-9][a-z0-9.-]+[.][a-z]+$", var.origin_tls.hostname)) &&
      can(regex("^arn:aws:secretsmanager:us-east-1:[0-9]{12}:secret:[a-zA-Z0-9/_+=.@-]+$", var.origin_tls.secret_arn)) &&
      can(regex("^Z[A-Z0-9]+$", var.origin_tls.zone_id))
    )
    error_message = "Check origin_tls hostname, public zone ID and secret ARN."
  }
}
resource "aws_route53_record" "api" {
  count           = var.origin_tls == null ? 0 : 1
  zone_id         = var.origin_tls.zone_id
  name            = var.origin_tls.hostname
  type            = "A"
  ttl             = 300
  records         = [aws_eip.api.public_ip]
  allow_overwrite = false
}
