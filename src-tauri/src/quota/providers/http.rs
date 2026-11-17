use std::{
    io::{ErrorKind, Read},
    time::Duration,
};

use crate::quota::model::ProviderError;

pub struct HttpRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
}

pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    pub retry_after_secs: Option<u64>,
}

pub trait HttpTransport: Send + Sync {
    fn get(&self, request: &HttpRequest) -> Result<HttpResponse, ProviderError>;

    fn get_with_timeout(
        &self,
        request: &HttpRequest,
        _timeout: Duration,
    ) -> Result<HttpResponse, ProviderError> {
        self.get(request)
    }
}

pub struct ReqwestTransport(reqwest::blocking::Client);

impl HttpTransport for ReqwestTransport {
    fn get(&self, request: &HttpRequest) -> Result<HttpResponse, ProviderError> {
        self.execute(reqwest::Method::GET, request, None, None)
    }

    fn get_with_timeout(
        &self,
        request: &HttpRequest,
        timeout: Duration,
    ) -> Result<HttpResponse, ProviderError> {
        self.execute(reqwest::Method::GET, request, None, Some(timeout))
    }
}

impl ReqwestTransport {
    pub fn new() -> Result<Self, crate::quota::error::AppError> {
        reqwest::blocking::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(10))
            .user_agent("PersonalWorkbench-UsageCenter/0.1")
            .build()
            .map(Self)
            .map_err(|_| crate::quota::error::AppError::internal("额度 HTTP 客户端初始化失败"))
    }

    fn execute(
        &self,
        method: reqwest::Method,
        request: &HttpRequest,
        body: Option<&str>,
        timeout: Option<Duration>,
    ) -> Result<HttpResponse, ProviderError> {
        let allowed = reqwest::Url::parse(&request.url).ok().is_some_and(|u| {
            u.scheme() == "https"
                && u.username().is_empty()
                && u.password().is_none()
                && u.port_or_known_default() == Some(443)
                && matches!(
                    u.host_str(),
                    Some(
                        "api.deepseek.com"
                            | "api.moonshot.cn"
                            | "api.moonshot.ai"
                            | "open.bigmodel.cn"
                            | "api.z.ai"
                            | "business.aliyuncs.com"
                            | "chatgpt.com"
                            | "cli-chat-proxy.grok.com"
                    )
                )
        });
        if !allowed {
            return Err(ProviderError {
                code: "ENDPOINT".into(),
                message: "非允许的额度服务地址".into(),
                retryable: false,
            });
        }
        let mut builder = self.0.request(method, &request.url);
        for (name, value) in &request.headers {
            builder = builder.header(name, value);
        }
        if let Some(body) = body {
            builder = builder.body(body.to_string());
        }
        if let Some(timeout) = timeout {
            builder = builder.timeout(timeout);
        }
        let response = builder.send().map_err(|error| ProviderError {
            code: if error.is_timeout() {
                "TIMEOUT"
            } else {
                "NETWORK"
            }
            .to_string(),
            message: if error.is_timeout() {
                "请求超时".to_string()
            } else {
                "网络请求失败".to_string()
            },
            retryable: true,
        })?;
        let status = response.status().as_u16();
        let retry_after_secs = response
            .headers()
            .get("retry-after")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| {
                value.trim().parse::<u64>().ok().or_else(|| {
                    let date = chrono::DateTime::parse_from_rfc2822(value).ok()?;
                    Some(
                        (date.with_timezone(&chrono::Utc) - chrono::Utc::now())
                            .num_seconds()
                            .max(0) as u64,
                    )
                })
            });
        let mut bytes = Vec::new();
        response
            .take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| {
                let timed_out = error.kind() == ErrorKind::TimedOut
                    || error
                        .get_ref()
                        .and_then(|cause| cause.downcast_ref::<reqwest::Error>())
                        .is_some_and(reqwest::Error::is_timeout);
                ProviderError {
                    code: if timed_out { "TIMEOUT" } else { "NETWORK" }.into(),
                    message: if timed_out {
                        "读取额度响应超时"
                    } else {
                        "读取响应失败"
                    }
                    .into(),
                    retryable: true,
                }
            })?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(ProviderError {
                code: "RESPONSE_LIMIT".into(),
                message: "额度响应超过大小限制".into(),
                retryable: false,
            });
        }
        let body = String::from_utf8_lossy(&bytes).into_owned();
        Ok(HttpResponse {
            status,
            body,
            retry_after_secs,
        })
    }
}
