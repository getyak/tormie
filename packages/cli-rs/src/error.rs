use serde::Serialize;

#[derive(Debug, Serialize)]
pub(crate) struct Failure {
    pub code: String,
    pub http_status: u16,
    pub retryable: bool,
    pub next_action: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing_scopes: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub granted_scopes: Option<Vec<String>>,
    #[serde(skip)]
    pub exit: u8,
}

impl Failure {
    pub fn input(message: impl Into<String>) -> Self {
        Self {
            code: "invalid_arguments".into(),
            http_status: 0,
            retryable: false,
            next_action: "Check help or schema for the command, then correct the input.".into(),
            message: message.into(),
            missing_scopes: None,
            granted_scopes: None,
            exit: 2,
        }
    }

    pub fn operational(code: impl Into<String>, status: u16, action: &str) -> Self {
        Self {
            code: code.into(),
            http_status: status,
            retryable: status == 0 || status == 408 || status == 429 || status >= 500,
            next_action: action.into(),
            message: "Tormie could not complete the operation.".into(),
            missing_scopes: None,
            granted_scopes: None,
            exit: 1,
        }
    }

    pub fn scopes(mut self, missing: Vec<String>, granted: Option<Vec<String>>) -> Self {
        self.missing_scopes = (!missing.is_empty()).then_some(missing);
        self.granted_scopes = granted;
        self
    }
}
