# Repeat plans do not extend the bootstrap window.
resource "terraform_data" "bootstrap" {
  input = timestamp()
  lifecycle {
    ignore_changes = [input]
  }
}
locals {
  bootstrap_until = timeadd(terraform_data.bootstrap.output, "4h")
}
output "bootstrap_until" {
  value = local.bootstrap_until
}
