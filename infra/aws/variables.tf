variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "urls" {
  description = "Sites to check from outside the home network."
  type        = list(string)
  default     = ["https://status.inrcade.in/", "https://inrcade.in/"]
}

variable "alert_email" {
  description = "Where alerts go. AWS sends a confirmation link to it first."
  type        = string
}
