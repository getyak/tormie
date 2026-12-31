use clap::{Args, builder::NonEmptyStringValueParser, value_parser};
use serde_json::Value;
use uuid::{Uuid, Variant};

use crate::{api::Api, error::Failure};

const RECORDS_READ_SCOPE: &str = "records:read";

#[derive(Args, Debug)]
pub(crate) struct ListArgs {
    /// Filter records by text or tag.
    #[arg(long, value_parser = NonEmptyStringValueParser::new())]
    q: Option<String>,
    #[command(flatten)]
    page: PageArgs,
}

impl ListArgs {
    pub(crate) fn execute(self, api: &Api) -> Result<Value, Failure> {
        self.page.execute(api, self.q.as_deref())
    }
}

#[derive(Args, Debug)]
pub(crate) struct SearchArgs {
    /// Find records by text or tag.
    #[arg(long, value_parser = NonEmptyStringValueParser::new())]
    q: String,
    #[command(flatten)]
    page: PageArgs,
}

impl SearchArgs {
    pub(crate) fn execute(self, api: &Api) -> Result<Value, Failure> {
        self.page.execute(api, Some(&self.q))
    }
}

#[derive(Args, Debug)]
struct PageArgs {
    /// Continue from the previous page's cursor.
    #[arg(long, value_parser = NonEmptyStringValueParser::new())]
    cursor: Option<String>,
    /// Number of records to return.
    #[arg(long, default_value_t = 60, value_parser = value_parser!(u8).range(1..=100))]
    limit: u8,
}

fn local_timezone() -> Option<String> {
    std::env::var("TZ")
        .ok()
        .or_else(|| iana_time_zone::get_timezone().ok())
        .filter(|zone| zone.parse::<chrono_tz::Tz>().is_ok())
}

impl PageArgs {
    fn execute(&self, api: &Api, q: Option<&str>) -> Result<Value, Failure> {
        api.check_scope(RECORDS_READ_SCOPE)?;
        let limit = self.limit.to_string();
        let timezone = local_timezone();
        api.get(
            "/records",
            &self.query_with_timezone(q, &limit, timezone.as_deref()),
        )
    }

    fn query<'a>(&'a self, q: Option<&'a str>, limit: &'a str) -> Vec<(&'static str, &'a str)> {
        self.query_with_timezone(q, limit, None)
    }

    fn query_with_timezone<'a>(
        &'a self,
        q: Option<&'a str>,
        limit: &'a str,
        timezone: Option<&'a str>,
    ) -> Vec<(&'static str, &'a str)> {
        let mut query = Vec::new();
        if let Some(q) = q {
            query.push(("q", q));
            query.push(("match", "keywords"));
            if let Some(timezone) = timezone {
                query.push(("timezone", timezone));
            }
        }
        query.push(("limit", limit));
        if let Some(cursor) = self.cursor.as_deref() {
            query.push(("cursor", cursor));
        }
        query
    }
}

#[derive(Args, Debug)]
pub(crate) struct ReadArgs {
    /// Record UUID.
    #[arg(long, value_name = "UUID", value_parser = parse_record_id)]
    id: String,
}

impl ReadArgs {
    pub(crate) fn execute(self, api: &Api) -> Result<Value, Failure> {
        api.check_scope(RECORDS_READ_SCOPE)?;
        api.get(&self.path(), &[])
    }

    fn path(&self) -> String {
        format!("/records/{}", self.id)
    }
}

fn parse_record_id(value: &str) -> Result<String, &'static str> {
    let id = Uuid::try_parse(value).map_err(|_| "Provide a record UUID.")?;
    if value.len() != 36
        || id.get_variant() != Variant::RFC4122
        || !(1..=8).contains(&id.get_version_num())
    {
        return Err("Provide a record UUID.");
    }
    // Stored record IDs are case-sensitive, so keep the original spelling.
    Ok(value.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::{Parser, Subcommand, error::ErrorKind};

    #[derive(Parser, Debug)]
    struct Cli {
        #[command(subcommand)]
        command: Command,
    }

    #[derive(Subcommand, Debug)]
    enum Command {
        List(ListArgs),
        Search(SearchArgs),
        Read(ReadArgs),
    }

    #[test]
    fn list_defaults_to_sixty_unfiltered_records() {
        let Command::List(args) = Cli::parse_from(["notes", "list"]).command else {
            panic!("expected notes list");
        };

        let limit = args.page.limit.to_string();
        assert_eq!(
            args.page.query(args.q.as_deref(), &limit),
            [("limit", "60")]
        );
    }

    #[test]
    fn list_accepts_optional_search_filter_and_opaque_cursor() {
        let Command::List(args) = Cli::parse_from([
            "notes",
            "list",
            "--q",
            "  合同 + C#  ",
            "--cursor",
            "next+/=&",
            "--limit",
            "1",
        ])
        .command
        else {
            panic!("expected notes list");
        };

        let limit = args.page.limit.to_string();
        assert_eq!(
            args.page.query(args.q.as_deref(), &limit),
            [
                ("q", "  合同 + C#  "),
                ("match", "keywords"),
                ("limit", "1"),
                ("cursor", "next+/=&")
            ]
        );
    }

    #[test]
    fn search_sends_query_with_paging() {
        let Command::Search(args) = Cli::parse_from([
            "notes",
            "search",
            "--q",
            "周报 & C++",
            "--cursor",
            "second-page",
            "--limit",
            "100",
        ])
        .command
        else {
            panic!("expected notes search");
        };

        let limit = args.page.limit.to_string();
        assert_eq!(
            args.page.query(Some(&args.q), &limit),
            [
                ("q", "周报 & C++"),
                ("match", "keywords"),
                ("limit", "100"),
                ("cursor", "second-page")
            ]
        );
    }

    #[test]
    fn search_sends_timezone_with_keyword_query() {
        let Command::Search(args) =
            Cli::parse_from(["notes", "search", "--q", "上周 海边"]).command
        else {
            panic!("expected notes search");
        };

        let limit = args.page.limit.to_string();
        assert_eq!(
            args.page
                .query_with_timezone(Some(&args.q), &limit, Some("Asia/Shanghai")),
            [
                ("q", "上周 海边"),
                ("match", "keywords"),
                ("timezone", "Asia/Shanghai"),
                ("limit", "60")
            ]
        );
    }

    #[test]
    fn search_requires_a_nonempty_query() {
        assert_eq!(
            Cli::try_parse_from(["notes", "search"]).unwrap_err().kind(),
            ErrorKind::MissingRequiredArgument
        );
        assert_eq!(
            Cli::try_parse_from(["notes", "search", "--q", ""])
                .unwrap_err()
                .kind(),
            ErrorKind::InvalidValue
        );
    }

    #[test]
    fn list_and_search_reject_out_of_range_limits() {
        for command in ["list", "search"] {
            for limit in ["0", "101", "1.5"] {
                assert_eq!(
                    Cli::try_parse_from(["notes", command, "--q", "phrase", "--limit", limit])
                        .unwrap_err()
                        .kind(),
                    ErrorKind::ValueValidation
                );
            }
        }
    }

    #[test]
    fn read_preserves_the_record_id_case_in_the_path() {
        let Command::Read(args) = Cli::parse_from([
            "notes",
            "read",
            "--id",
            "ABCDEF12-3456-4789-8ABC-DEF012345678",
        ])
        .command
        else {
            panic!("expected notes read");
        };

        assert_eq!(args.path(), "/records/ABCDEF12-3456-4789-8ABC-DEF012345678");
    }

    #[test]
    fn read_requires_a_uuid() {
        assert_eq!(
            Cli::try_parse_from(["notes", "read"]).unwrap_err().kind(),
            ErrorKind::MissingRequiredArgument
        );
        for id in [
            "../records",
            "abcdef12345647898abcdef012345678",
            "00000000-0000-0000-0000-000000000000",
        ] {
            assert_eq!(
                Cli::try_parse_from(["notes", "read", "--id", id])
                    .unwrap_err()
                    .kind(),
                ErrorKind::ValueValidation
            );
        }
    }
}
