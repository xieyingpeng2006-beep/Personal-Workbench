use super::{cell_address, CellContent, CellEdit, Change, MAX_BYTES};
use roxmltree::{Document, Node, ParsingOptions};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::{Cursor, Read, Write},
    ops::Range,
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const STRICT_MAIN: &str = "http://purl.oclc.org/ooxml/spreadsheetml/main";
const OFFICE_REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const STRICT_REL: &str = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const PACKAGE_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const TYPES: &str = "http://schemas.openxmlformats.org/package/2006/content-types";
const XML_LIMIT: u64 = 32 * 1024 * 1024;
const MAX_ENTRIES: usize = 4096;

type Archive<'a> = ZipArchive<Cursor<&'a [u8]>>;
type XmlNode<'a, 'b> = Node<'a, 'b>;
type Position = (u32, u32);

#[derive(Default)]
struct Patches(BTreeMap<(usize, usize), String>);

impl Patches {
    fn replace(&mut self, range: Range<usize>, value: impl AsRef<str>) {
        self.0
            .entry((range.start, range.end))
            .or_default()
            .push_str(value.as_ref());
    }

    fn render(self, source: &str) -> Result<String, String> {
        let mut output = String::with_capacity(source.len());
        let mut copied = 0;
        for ((start, end), value) in self.0 {
            output.push_str(source.get(copied..start).ok_or("工作簿 XML 修改范围冲突")?);
            output.push_str(&value);
            copied = end;
        }
        output.push_str(source.get(copied..).ok_or("工作簿 XML 修改范围无效")?);
        Ok(output)
    }
}

fn package_error(error: impl std::fmt::Display) -> String {
    format!("无法处理工作簿文件包：{error}")
}

fn parse(data: &str) -> Result<Document<'_>, String> {
    Document::parse_with_options(
        data,
        ParsingOptions {
            allow_dtd: false,
            nodes_limit: 1_500_000,
        },
    )
    .map_err(|error| format!("工作簿 XML 无效：{error}"))
}

fn read_part(zip: &mut Archive<'_>, name: &str) -> Result<String, String> {
    let part = zip.by_name(name).map_err(package_error)?;
    if part.is_dir() || part.size() > XML_LIMIT {
        return Err("工作簿 XML 部件超出处理上限".into());
    }
    let mut data = String::new();
    part.take(XML_LIMIT + 1)
        .read_to_string(&mut data)
        .map_err(package_error)?;
    if data.len() as u64 > XML_LIMIT {
        return Err("工作簿 XML 部件超出处理上限".into());
    }
    Ok(data)
}

fn package_path(base: &str, target: &str) -> Result<String, String> {
    let mut parts: Vec<String> = if target.starts_with('/') {
        Vec::new()
    } else {
        base.rsplit_once('/').map_or(Vec::new(), |(directory, _)| {
            directory.split('/').map(str::to_owned).collect()
        })
    };
    for segment in target.strip_prefix('/').unwrap_or(target).split('/') {
        let segment = percent_encoding::percent_decode_str(segment)
            .decode_utf8()
            .map_err(package_error)?;
        match segment.as_ref() {
            "." => {}
            ".." if parts.pop().is_some() => {}
            ".." => return Err("工作簿内部路径超出文件包".into()),
            value
                if value.is_empty()
                    || value
                        .chars()
                        .any(|c| c.is_control() || "/\\:#?".contains(c)) =>
            {
                return Err("工作簿内部路径无效".into());
            }
            _ => parts.push(segment.into_owned()),
        }
    }
    if parts.is_empty() {
        return Err("工作簿缺少内部路径".into());
    }
    Ok(parts.join("/"))
}

fn relation_type(kind: &str, name: &str) -> bool {
    [OFFICE_REL, STRICT_REL].iter().any(|prefix| {
        kind.strip_prefix(prefix)
            .and_then(|kind| kind.strip_prefix('/'))
            == Some(name)
    })
}

fn tag(node: XmlNode<'_, '_>, namespace: &str, name: &str) -> bool {
    node.has_tag_name((namespace, name))
}

fn relationships<'a, 'input>(
    document: &'a Document<'input>,
) -> Result<Vec<XmlNode<'a, 'input>>, String> {
    let root = document.root_element();
    if !tag(root, PACKAGE_REL, "Relationships") {
        return Err("工作簿关系表无效".into());
    }
    Ok(root
        .children()
        .filter(|node| tag(*node, PACKAGE_REL, "Relationship"))
        .collect())
}

fn internal_target(base: &str, node: XmlNode<'_, '_>) -> Result<String, String> {
    if !matches!(node.attribute("TargetMode"), None | Some("Internal")) {
        return Err("工作表指向外部文件".into());
    }
    package_path(base, node.attribute("Target").ok_or("缺少工作簿关系路径")?)
}

struct Sheet {
    name: String,
    path: Option<String>,
}

struct Workbook<'a> {
    zip: Archive<'a>,
    sheets: Vec<Sheet>,
    workbook: String,
    workbook_path: String,
    manifest: String,
    rels: String,
    rels_path: String,
    shared_strings_path: Option<String>,
    styles_path: Option<String>,
    calc_chain: Option<String>,
}

impl<'a> Workbook<'a> {
    fn open(bytes: &'a [u8], macro_enabled: bool) -> Result<Self, String> {
        let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(package_error)?;
        if zip.len() > MAX_ENTRIES {
            return Err("工作簿包含过多文件包部件".into());
        }
        let mut names = HashSet::new();
        for index in 0..zip.len() {
            let part = zip.by_index_raw(index).map_err(package_error)?;
            let key = part.name().map_err(package_error)?.to_ascii_lowercase();
            if part.encrypted() || key.starts_with("_xmlsignatures/") || !names.insert(key) {
                return Err("暂无法编辑加密、带文档签名或含重复部件的工作簿".into());
            }
        }
        let root_rels = read_part(&mut zip, "_rels/.rels")?;
        let root_doc = parse(&root_rels)?;
        let root_relations = relationships(&root_doc)?;
        if root_relations.iter().any(|relation| {
            relation
                .attribute("Type")
                .is_some_and(|kind| kind.contains("/digital-signature/"))
        }) {
            return Err("带文档签名的工作簿不能编辑".into());
        }
        let location = root_relations
            .iter()
            .find(|relation| {
                relation_type(
                    relation.attribute("Type").unwrap_or_default(),
                    "officeDocument",
                )
            })
            .ok_or("找不到工作簿主部件")?;
        let workbook_path = internal_target("", *location)?;
        let manifest = read_part(&mut zip, "[Content_Types].xml")?;
        let types = parse(&manifest)?;
        let kind = if macro_enabled {
            "application/vnd.ms-excel.sheet.macroEnabled.main+xml"
        } else {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
        };
        let overrides = types
            .root_element()
            .children()
            .filter(|node| tag(*node, TYPES, "Override"));
        if !overrides.into_iter().any(|node| {
            node.attribute("ContentType") == Some(kind)
                && node
                    .attribute("PartName")
                    .and_then(|name| package_path("", name).ok())
                    .as_deref()
                    == Some(&workbook_path)
        }) {
            return Err("工作簿内容与 .xlsx 或 .xlsm 扩展名不匹配".into());
        }
        let workbook = read_part(&mut zip, &workbook_path)?;
        let doc = parse(&workbook)?;
        let root = doc.root_element();
        let namespace = root
            .tag_name()
            .namespace()
            .filter(|value| matches!(*value, MAIN | STRICT_MAIN))
            .filter(|_| root.tag_name().name() == "workbook")
            .ok_or("工作簿主部件格式无效")?;
        let rels_path = workbook_path.rsplit_once('/').map_or_else(
            || format!("_rels/{workbook_path}.rels"),
            |(dir, leaf)| format!("{dir}/_rels/{leaf}.rels"),
        );
        let rels = read_part(&mut zip, &rels_path)?;
        let rel_doc = parse(&rels)?;
        let mut relations = HashMap::new();
        let mut shared_strings_path = None;
        let mut styles_path = None;
        let mut calc_chain = None;
        for node in relationships(&rel_doc)? {
            let id = node.attribute("Id").ok_or("工作簿关系 ID 无效")?;
            let kind = node.attribute("Type").unwrap_or_default();
            if relations.insert(id, node).is_some() {
                return Err("工作簿关系 ID 重复".into());
            }
            if relation_type(kind, "sharedStrings") {
                shared_strings_path = Some(internal_target(&workbook_path, node)?);
            } else if relation_type(kind, "styles") {
                styles_path = Some(internal_target(&workbook_path, node)?);
            } else if relation_type(kind, "calcChain") {
                let target = internal_target(&workbook_path, node)?;
                if calc_chain.is_some() || !types.root_element().children().any(|node| {
                    tag(node, TYPES, "Override") &&
                        node.attribute("ContentType") == Some("application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml") &&
                        node.attribute("PartName").and_then(|name| package_path("", name).ok()).as_ref() == Some(&target)
                }) {
                    return Err("工作簿公式计算链关系无效".into());
                }
                calc_chain = Some(target);
            }
        }
        let rel_namespace = if namespace == MAIN {
            OFFICE_REL
        } else {
            STRICT_REL
        };
        let sheet_list = root
            .children()
            .find(|node| tag(*node, namespace, "sheets"))
            .ok_or("工作簿没有工作表列表")?;
        let mut sheet_names = HashSet::new();
        let mut sheet_paths = HashSet::new();
        let mut sheets = Vec::new();
        for sheet in sheet_list
            .children()
            .filter(|node| tag(*node, namespace, "sheet"))
        {
            let name = sheet.attribute("name").ok_or("工作表名称缺失")?;
            if !sheet_names.insert(name.to_lowercase()) {
                return Err("工作表名称重复".into());
            }
            let relation = sheet
                .attribute((rel_namespace, "id"))
                .and_then(|id| relations.get(id))
                .ok_or("工作表的关系路径缺失")?;
            let path = if relation_type(relation.attribute("Type").unwrap_or_default(), "worksheet")
            {
                let path = internal_target(&workbook_path, *relation)?;
                if !sheet_paths.insert(path.clone()) {
                    return Err("工作表引用了重复部件".into());
                }
                Some(path)
            } else {
                None
            };
            sheets.push(Sheet {
                name: name.to_owned(),
                path,
            });
        }
        if sheets.is_empty() {
            return Err("工作簿没有工作表".into());
        }
        Ok(Self {
            zip,
            sheets,
            workbook,
            workbook_path,
            manifest,
            rels,
            rels_path,
            shared_strings_path,
            styles_path,
            calc_chain,
        })
    }

    fn changes(
        &mut self,
        edits: &[CellEdit],
    ) -> Result<(Vec<Change>, BTreeMap<String, String>), String> {
        let mut groups = BTreeMap::<usize, Vec<(usize, &CellEdit)>>::new();
        for (index, edit) in edits.iter().enumerate() {
            let sheet = self
                .sheets
                .iter()
                .position(|sheet| sheet.name == edit.sheet)
                .ok_or_else(|| format!("找不到工作表 {}", edit.sheet))?;
            groups.entry(sheet).or_default().push((index, edit));
        }
        let shared = self
            .shared_strings_path
            .as_deref()
            .map(|path| read_part(&mut self.zip, path))
            .transpose()?;
        let shared_doc = shared.as_deref().map(parse).transpose()?;
        let shared_strings = shared_doc.as_ref().map_or_else(Vec::new, |doc| {
            let root = doc.root_element();
            root.children()
                .filter(|node| spreadsheet_tag(*node, "si"))
                .collect()
        });
        let mut changes = Vec::with_capacity(edits.len());
        let mut parts = BTreeMap::new();
        let mut edited_bytes = 0;
        let mut unlocked: Option<HashSet<usize>> = None;
        for (index, sheet_edits) in groups {
            let sheet = &self.sheets[index];
            let path = sheet
                .path
                .as_ref()
                .ok_or("只支持编辑普通工作表中的单元格")?;
            let data = read_part(&mut self.zip, path)?;
            let document = parse(&data)?;
            let sheet = document.root_element();
            if child(sheet, "sheetProtection").is_some() && unlocked.is_none() {
                let styles = self
                    .styles_path
                    .as_deref()
                    .map(|path| read_part(&mut self.zip, path))
                    .transpose()?;
                unlocked = Some(
                    styles
                        .as_deref()
                        .map(unlocked_styles)
                        .transpose()?
                        .unwrap_or_default(),
                );
            }
            let (sheet_changes, rewritten) = edit_sheet(
                sheet,
                &data,
                &sheet_edits,
                &shared_strings,
                unlocked.as_ref(),
            )?;
            changes.extend(sheet_changes);
            if rewritten != data {
                edited_bytes += rewritten.len() as u64;
                if edited_bytes > MAX_BYTES {
                    return Err("此次编辑涉及的工作表 XML 超出处理上限".into());
                }
                parts.insert(path.clone(), rewritten);
            }
        }
        changes.sort_by_key(|(index, _)| *index);
        Ok((
            changes.into_iter().map(|(_, change)| change).collect(),
            parts,
        ))
    }

    fn save(mut self, mut parts: BTreeMap<String, String>) -> Result<Vec<u8>, String> {
        parts.insert(
            self.workbook_path.clone(),
            mark_recalculation(&self.workbook)?,
        );
        if let Some(path) = &self.calc_chain {
            let document = parse(&self.rels)?;
            let mut patches = Patches::default();
            for node in relationships(&document)? {
                if relation_type(node.attribute("Type").unwrap_or_default(), "calcChain") {
                    patches.replace(node.range(), "");
                }
            }
            parts.insert(self.rels_path.clone(), patches.render(&self.rels)?);
            let document = parse(&self.manifest)?;
            let mut patches = Patches::default();
            for node in document
                .root_element()
                .children()
                .filter(|node| tag(*node, TYPES, "Override"))
            {
                if node
                    .attribute("PartName")
                    .and_then(|name| package_path("", name).ok())
                    .as_ref()
                    == Some(path)
                {
                    patches.replace(node.range(), "");
                }
            }
            parts.insert(
                "[Content_Types].xml".into(),
                patches.render(&self.manifest)?,
            );
        }
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for index in 0..self.zip.len() {
            let file = self.zip.by_index_raw(index).map_err(package_error)?;
            let name = file.name().map_err(package_error)?;
            if self.calc_chain.as_deref() == Some(name.as_ref()) {
                continue;
            }
            if let Some(data) = parts.remove(name.as_ref()) {
                writer.start_file(name, options).map_err(package_error)?;
                writer.write_all(data.as_bytes()).map_err(package_error)?;
            } else {
                writer.raw_copy_file(file).map_err(package_error)?;
            }
        }
        if !parts.is_empty() {
            return Err("部分工作簿部件无法写回".into());
        }
        let result = writer.finish().map_err(package_error)?.into_inner();
        if result.len() as u64 > MAX_BYTES {
            return Err("修改后工作簿超过文件大小上限".into());
        }
        Ok(result)
    }
}

fn spreadsheet_tag(node: XmlNode<'_, '_>, name: &str) -> bool {
    tag(node, MAIN, name) || tag(node, STRICT_MAIN, name)
}

pub(super) fn inspect(bytes: &[u8], macro_enabled: bool) -> Result<Vec<String>, String> {
    Ok(Workbook::open(bytes, macro_enabled)?
        .sheets
        .into_iter()
        .map(|sheet| sheet.name)
        .collect())
}

pub(super) fn preview(
    bytes: &[u8],
    macro_enabled: bool,
    edits: &[CellEdit],
) -> Result<Vec<Change>, String> {
    Workbook::open(bytes, macro_enabled)?
        .changes(edits)
        .map(|(changes, _)| changes)
}

pub(super) fn rewrite(
    bytes: &[u8],
    macro_enabled: bool,
    edits: &[CellEdit],
) -> Result<Vec<u8>, String> {
    let mut workbook = Workbook::open(bytes, macro_enabled)?;
    let (_, parts) = workbook.changes(edits)?;
    if parts.is_empty() {
        return Ok(bytes.to_vec());
    }
    workbook.save(parts)
}

fn child<'a, 'input>(node: XmlNode<'a, 'input>, name: &str) -> Option<XmlNode<'a, 'input>> {
    node.children().find(|node| spreadsheet_tag(*node, name))
}

fn address(value: &str) -> Result<Position, String> {
    let value = cell_address(value).ok_or("工作表含无效单元格地址")?;
    let split = value
        .bytes()
        .position(|byte| byte.is_ascii_digit())
        .expect("validated address");
    let (column, row) = value.split_at(split);
    let column = column
        .bytes()
        .fold(0, |column, byte| column * 26 + u32::from(byte - b'A' + 1));
    Ok((row.parse().map_err(package_error)?, column))
}

struct CellRange {
    first: Position,
    last: Position,
}

impl CellRange {
    fn parse(value: &str) -> Result<Self, String> {
        let (first, last) = value.split_once(':').unwrap_or((value, value));
        let (first, last) = (address(first)?, address(last)?);
        if first.0 > last.0 || first.1 > last.1 {
            return Err("工作表含无效单元格范围".into());
        }
        Ok(Self { first, last })
    }

    fn contains(&self, (row, column): Position) -> bool {
        (self.first.0..=self.last.0).contains(&row)
            && (self.first.1..=self.last.1).contains(&column)
    }

    fn include(&mut self, (row, column): Position) {
        self.first = (row.min(self.first.0), column.min(self.first.1));
        self.last = (row.max(self.last.0), column.max(self.last.1));
    }

    fn reference(&self) -> String {
        fn cell_name((row, mut column): Position) -> String {
            let mut letters = Vec::new();
            while column != 0 {
                column -= 1;
                letters.push(char::from(b'A' + (column % 26) as u8));
                column /= 26;
            }
            let column: String = letters.into_iter().rev().collect();
            format!("{column}{row}")
        }
        if self.first == self.last {
            return cell_name(self.first);
        }
        format!("{}:{}", cell_name(self.first), cell_name(self.last))
    }
}

fn opening(source: &str, node: XmlNode<'_, '_>) -> Result<(Range<usize>, String), String> {
    let start = node.range().start;
    let mut reader = quick_xml::Reader::from_str(&source[start..node.range().end]);
    let name = match reader.read_event().map_err(package_error)? {
        quick_xml::events::Event::Start(start) | quick_xml::events::Event::Empty(start) => {
            start.name().as_ref().to_owned()
        }
        _ => return Err("无法定位工作簿 XML 元素".into()),
    };
    Ok((start..start + reader.buffer_position() as usize, name))
}

fn open_with_attrs(
    source: &str,
    node: XmlNode<'_, '_>,
    opening_range: Range<usize>,
    remove: &[&str],
) -> String {
    let mut output = String::new();
    let mut copied = opening_range.start;
    for attr in node
        .attributes()
        .filter(|attr| attr.namespace().is_none() && remove.contains(&attr.name()))
    {
        let range = attr.range();
        output.push_str(source[copied..range.start].trim_end_matches([' ', '\t', '\r', '\n']));
        copied = range.end;
    }
    let remaining = &source[copied..opening_range.end - 1];
    output.push_str(remaining.strip_suffix('/').unwrap_or(remaining));
    output
}

fn close_at(source: &str, node: XmlNode<'_, '_>) -> Result<usize, String> {
    let range = node.range();
    source[range.clone()]
        .rfind("</")
        .map(|offset| range.start + offset)
        .ok_or_else(|| "工作簿缺少 XML 结束标签".into())
}

fn prefix(name: &str) -> &str {
    name.rsplit_once(':')
        .map_or("", |(prefix, _)| &name[..prefix.len() + 1])
}

fn append_children(
    source: &str,
    parent: XmlNode<'_, '_>,
    additions: &str,
    patches: &mut Patches,
) -> Result<(), String> {
    if additions.is_empty() {
        return Ok(());
    }
    let (range, name) = opening(source, parent)?;
    if range.end == parent.range().end {
        let start = open_with_attrs(source, parent, range, &[]);
        patches.replace(parent.range(), format!("{start}>{additions}</{name}>"));
    } else {
        let end = close_at(source, parent)?;
        patches.replace(end..end, additions);
    }
    Ok(())
}

fn mark_recalculation(source: &str) -> Result<String, String> {
    let doc = parse(source)?;
    let workbook = doc.root_element();
    let mut patches = Patches::default();
    let attrs = r#" fullCalcOnLoad="1" forceFullCalc="1""#;
    if let Some(calc) = child(workbook, "calcPr") {
        let (range, _) = opening(source, calc)?;
        let edited = open_with_attrs(
            source,
            calc,
            range.clone(),
            &["fullCalcOnLoad", "forceFullCalc"],
        );
        let ending = if range.end == calc.range().end {
            "/>"
        } else {
            ">"
        };
        patches.replace(range, format!("{edited}{attrs}{ending}"));
    } else {
        let (_, name) = opening(source, workbook)?;
        let qualified = format!("{}calcPr", prefix(&name));
        let node = format!("<{qualified}{attrs}/>");
        let following = [
            "oleSize",
            "customWorkbookViews",
            "pivotCaches",
            "smartTagPr",
            "smartTagTypes",
            "webPublishing",
            "fileRecoveryPr",
            "webPublishObjects",
            "extLst",
        ];
        if let Some(next) = workbook
            .children()
            .find(|n| following.iter().any(|name| spreadsheet_tag(*n, name)))
        {
            let offset = next.range().start;
            patches.replace(offset..offset, node);
        } else {
            append_children(source, workbook, &node, &mut patches)?;
        }
    }
    patches.render(source)
}

fn string_content(node: XmlNode<'_, '_>) -> String {
    let mut content = String::new();
    for run in node.children() {
        let text = if spreadsheet_tag(run, "t") {
            Some(run)
        } else if spreadsheet_tag(run, "r") {
            child(run, "t")
        } else {
            None
        };
        if let Some(text) = text.and_then(|text| text.text()) {
            content.push_str(&decode_text(text));
        }
    }
    content
}

// SpreadsheetML escapes literal underscores and some XML control characters as UTF-16 units.
fn escaped_unit(bytes: &[u8]) -> Option<u16> {
    if bytes.len() < 7 || bytes[0] != b'_' || !matches!(bytes[1], b'x' | b'X') || bytes[6] != b'_' {
        return None;
    }
    u16::from_str_radix(std::str::from_utf8(&bytes[2..6]).ok()?, 16).ok()
}

fn decode_text(mut text: &str) -> String {
    let mut utf16 = Vec::new();
    while let Some(index) = text.find('_') {
        utf16.extend(text[..index].encode_utf16());
        text = &text[index..];
        if let Some(unit) = escaped_unit(text.as_bytes()) {
            utf16.push(unit);
            text = &text[7..];
        } else {
            utf16.push(u16::from(b'_'));
            text = &text[1..];
        }
    }
    utf16.extend(text.encode_utf16());
    String::from_utf16_lossy(&utf16)
}

fn encode_text(text: &str) -> String {
    let mut encoded = String::new();
    for (index, char) in text.char_indices() {
        match char {
            '\r' => encoded.push_str("_x000D_"),
            '_' if escaped_unit(&text.as_bytes()[index..]).is_some() => encoded.push_str("_x005F_"),
            _ => encoded.push(char),
        }
    }
    quick_xml::escape::escape(encoded).into_owned()
}

fn describe(cell: Option<XmlNode<'_, '_>>, strings: &[XmlNode<'_, '_>]) -> Result<Value, String> {
    let Some(cell) = cell else {
        return Ok(json!({"kind":"empty","value":null}));
    };
    if let Some(formula) = child(cell, "f") {
        return Ok(
            json!({"kind":"formula","value":format!("={}",formula.text().unwrap_or_default())}),
        );
    }
    if cell.attribute("t") == Some("inlineStr") {
        return Ok(
            json!({"kind":"text","value":child(cell,"is").map(string_content).unwrap_or_default()}),
        );
    }
    let Some(value) = child(cell, "v").and_then(|value| value.text()) else {
        return Ok(json!({"kind":"empty","value":null}));
    };
    Ok(match cell.attribute("t").unwrap_or("n") {
        "s" => {
            let item = value
                .parse::<usize>()
                .ok()
                .and_then(|index| strings.get(index))
                .ok_or("共享字符串引用无效")?;
            json!({"kind":"text","value":string_content(*item)})
        }
        "b" if matches!(value, "0" | "1") => json!({"kind":"boolean","value":value == "1"}),
        "str" => json!({"kind":"text","value":decode_text(value)}),
        "n" => {
            let value = value
                .parse::<f64>()
                .ok()
                .filter(|value| value.is_finite())
                .ok_or("单元格的数字无效")?;
            json!({"kind":"number","value":value})
        }
        _ => json!({"kind":"other","value":value}),
    })
}

fn expected(content: &CellContent) -> Value {
    match content {
        CellContent::Empty => json!({"kind":"empty","value":null}),
        value => json!(value),
    }
}

fn cell_xml(open: &str, name: &str, content: &CellContent) -> String {
    let prefix = prefix(name);
    match content {
        CellContent::Empty => format!("{open}/>"),
        CellContent::Text(text) => format!(
            r#"{open} t="inlineStr"><{prefix}is><{prefix}t xml:space="preserve">{}</{prefix}t></{prefix}is></{name}>"#,
            encode_text(text),
        ),
        CellContent::Number(value) => format!("{open}><{prefix}v>{value}</{prefix}v></{name}>"),
        CellContent::Boolean(value) => format!(
            r#"{open} t="b"><{prefix}v>{}</{prefix}v></{name}>"#,
            u8::from(*value)
        ),
    }
}

fn new_cell(prefix: &str, edit: &CellEdit) -> String {
    if matches!(edit.content, CellContent::Empty) {
        return String::new();
    }
    let name = format!("{prefix}c");
    cell_xml(
        &format!(r#"<{name} r="{}""#, edit.cell),
        &name,
        &edit.content,
    )
}

fn blocked_ranges(sheet: XmlNode<'_, '_>, data: XmlNode<'_, '_>) -> Result<Vec<CellRange>, String> {
    let merges = child(sheet, "mergeCells")
        .into_iter()
        .flat_map(|node| node.children())
        .filter(|node| spreadsheet_tag(*node, "mergeCell"));
    let formulas = data.descendants().filter(|node| {
        spreadsheet_tag(*node, "f") && !matches!(node.attribute("t"), None | Some("normal"))
    });
    merges
        .chain(formulas)
        .filter_map(|node| node.attribute("ref"))
        .map(CellRange::parse)
        .collect()
}

fn unlocked_styles(source: &str) -> Result<HashSet<usize>, String> {
    fn unlocked(style: XmlNode<'_, '_>) -> Option<bool> {
        if matches!(style.attribute("applyProtection"), Some("0" | "false")) {
            return None;
        }
        child(style, "protection")
            .map(|protection| matches!(protection.attribute("locked"), Some("0" | "false")))
    }
    let doc = parse(source)?;
    let styles = doc.root_element();
    let base: Vec<_> = child(styles, "cellStyleXfs")
        .into_iter()
        .flat_map(|node| node.children())
        .filter(|node| spreadsheet_tag(*node, "xf"))
        .map(unlocked)
        .collect();
    Ok(child(styles, "cellXfs")
        .into_iter()
        .flat_map(|node| node.children())
        .filter(|node| spreadsheet_tag(*node, "xf"))
        .enumerate()
        .filter_map(|(index, style)| {
            let is_unlocked = unlocked(style)
                .or_else(|| {
                    let parent = style.attribute("xfId")?.parse::<usize>().ok()?;
                    base.get(parent).copied().flatten()
                })
                .unwrap_or(false);
            is_unlocked.then_some(index)
        })
        .collect())
}

fn edit_sheet(
    sheet: XmlNode<'_, '_>,
    source: &str,
    edits: &[(usize, &CellEdit)],
    strings: &[XmlNode<'_, '_>],
    unlocked: Option<&HashSet<usize>>,
) -> Result<(Vec<(usize, Change)>, String), String> {
    if !spreadsheet_tag(sheet, "worksheet") {
        return Err("工作表部件格式无效".into());
    }
    let protected = child(sheet, "sheetProtection")
        .is_some_and(|node| !matches!(node.attribute("sheet"), Some("0" | "false")));
    let data = child(sheet, "sheetData").ok_or("工作表缺少单元格区域")?;
    let blocked = blocked_ranges(sheet, data)?;
    let mut edits = edits
        .iter()
        .map(|(index, edit)| Ok((address(&edit.cell)?, *index, *edit)))
        .collect::<Result<Vec<_>, String>>()?;
    edits.sort_by_key(|(position, _, _)| *position);
    let mut edit_rows = BTreeMap::<u32, Vec<_>>::new();
    for (position, index, edit) in edits {
        if blocked.iter().any(|range| range.contains(position)) {
            return Err(format!(
                "{}!{} 位于合并区域或多格公式中",
                edit.sheet, edit.cell
            ));
        }
        edit_rows
            .entry(position.0)
            .or_default()
            .push((position.1, index, edit));
    }
    let mut rows = BTreeMap::new();
    let mut last = 0;
    for row in data.children().filter(|node| spreadsheet_tag(*node, "row")) {
        let index = match row.attribute("r") {
            Some(value) => value.parse::<u32>().map_err(package_error)?,
            None => last + 1,
        };
        if index <= last || index > 1_048_576 {
            return Err("工作表的行位置无效".into());
        }
        rows.insert(index, row);
        last = index;
    }
    let (_, data_name) = opening(source, data)?;
    let mut patches = Patches::default();
    let mut tail = String::new();
    let mut changes = Vec::new();
    let dimension = child(sheet, "dimension");
    let mut used_range = dimension
        .and_then(|node| node.attribute("ref"))
        .map(CellRange::parse)
        .transpose()?;

    for (row_idx, edits) in edit_rows {
        let row = rows.get(&row_idx).copied();
        let mut cells = BTreeMap::new();
        let mut last = 0;
        for cell in row
            .into_iter()
            .flat_map(|row| row.children())
            .filter(|node| spreadsheet_tag(*node, "c"))
        {
            let (row, column) = match cell.attribute("r") {
                Some(value) => address(value)?,
                None => (row_idx, last + 1),
            };
            if row != row_idx || column <= last || column > 16_384 {
                return Err("工作表的单元格顺序无效".into());
            }
            cells.insert(column, cell);
            last = column;
        }
        let mut added = String::new();
        let row_name = row
            .map(|row| opening(source, row))
            .transpose()?
            .map_or_else(|| format!("{}row", prefix(&data_name)), |(_, name)| name);
        let mut inserted = false;
        // Once a row has implicit addresses, inserting a cell before them would shift their meaning.
        let implicit = cells.values().any(|cell| cell.attribute("r").is_none());
        for (column, index, edit) in edits {
            let cell = cells.get(&column).copied();
            if protected
                && !cell
                    .and_then(|cell| cell.attribute("s"))
                    .and_then(|style| style.parse::<usize>().ok())
                    .is_some_and(|style| unlocked.is_some_and(|styles| styles.contains(&style)))
            {
                return Err(format!("{}!{} 是受保护的单元格", edit.sheet, edit.cell));
            }
            if cell.is_some_and(|node| {
                node.attribute("cm").is_some()
                    || node.attribute("vm").is_some()
                    || child(node, "f")
                        .is_some_and(|f| !matches!(f.attribute("t"), None | Some("normal")))
                    || node.children().any(|child| {
                        child.is_element()
                            && !["f", "v", "is"]
                                .iter()
                                .any(|name| spreadsheet_tag(child, name))
                    })
            }) {
                return Err(format!(
                    "{}!{} 使用了多格公式或特殊单元格类型",
                    edit.sheet, edit.cell
                ));
            }
            let before = describe(cell, strings)?;
            let after = expected(&edit.content);
            if before != after {
                if !matches!(edit.content, CellContent::Empty) {
                    if let Some(used_range) = used_range.as_mut() {
                        used_range.include((row_idx, column));
                    }
                }
                if let Some(cell) = cell {
                    let (range, name) = opening(source, cell)?;
                    let start = open_with_attrs(source, cell, range, &["t"]);
                    patches.replace(cell.range(), cell_xml(&start, &name, &edit.content));
                } else {
                    let xml = new_cell(prefix(&row_name), edit);
                    if !xml.is_empty() {
                        inserted = true;
                        if let Some((_, next)) = cells.range(column..).next() {
                            if implicit {
                                return Err("工作表缺少显式的单元格地址，无法在行中间插入".into());
                            }
                            let offset = next.range().start;
                            patches.replace(offset..offset, xml);
                        } else {
                            added.push_str(&xml);
                        }
                    }
                }
            }
            changes.push((
                index,
                Change {
                    sheet: edit.sheet.clone(),
                    cell: edit.cell.clone(),
                    before,
                    after,
                },
            ));
        }
        if let Some(row) = row {
            let (start, _) = opening(source, row)?;
            // spans is an optional optimization and would describe the old column range.
            if inserted && row.attribute("spans").is_some() && start.end != row.range().end {
                let opening = open_with_attrs(source, row, start.clone(), &["spans"]);
                patches.replace(start, format!("{opening}>"));
            }
            append_children(source, row, &added, &mut patches)?;
        } else if !added.is_empty() {
            let new = format!(r#"<{row_name} r="{row_idx}">{added}</{row_name}>"#);
            if let Some((_, next)) = rows.range(row_idx..).next() {
                if next.attribute("r").is_none() {
                    return Err("工作表缺少显式的行地址，无法在该位置插入行".into());
                }
                let offset = next.range().start;
                patches.replace(offset..offset, new);
            } else {
                tail.push_str(&new);
            }
        }
    }
    append_children(source, data, &tail, &mut patches)?;
    if let Some((attribute, bounds)) = dimension
        .and_then(|node| node.attribute_node("ref"))
        .zip(used_range)
    {
        let reference = bounds.reference();
        if attribute.value() != reference {
            patches.replace(attribute.range(), format!(r#"ref="{reference}""#));
        }
    }
    Ok((changes, patches.render(source)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(cell: &str, content: CellContent) -> CellEdit {
        CellEdit {
            sheet: "中文数据".into(),
            cell: cell.into(),
            content,
        }
    }

    fn part(zip: &mut Archive<'_>, path: &str) -> Vec<u8> {
        let mut data = Vec::new();
        zip.by_name(path).unwrap().read_to_end(&mut data).unwrap();
        data
    }

    fn macro_workbook() -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let parts = [
            (
                "[Content_Types].xml",
                format!(
                    r#"<Types xmlns="{TYPES}"><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>"#
                ),
            ),
            (
                "_rels/.rels",
                format!(
                    r#"<Relationships xmlns="{PACKAGE_REL}"><Relationship Id="rId1" Type="{OFFICE_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
                ),
            ),
            (
                "xl/workbook.xml",
                format!(
                    r#"<workbook xmlns="{MAIN}" xmlns:r="{OFFICE_REL}"><workbookPr codeName="ThisWorkbook"/><sheets><sheet name="中文数据" sheetId="1" r:id="r1"/><sheet name="作为参照" sheetId="2" r:id="r4"/></sheets><calcPr calcId="9" fullCalcOnLoad="0"/></workbook>"#
                ),
            ),
            (
                "xl/_rels/workbook.xml.rels",
                format!(
                    r#"<Relationships xmlns="{PACKAGE_REL}"><Relationship Id="r1" Type="{OFFICE_REL}/worksheet" Target="worksheets/data.xml"/><Relationship Id="r2" Type="{OFFICE_REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="r3" Type="{OFFICE_REL}/calcChain" Target="calcChain.xml"/><Relationship Id="r4" Type="{OFFICE_REL}/worksheet" Target="worksheets/other.xml"/><Relationship Id="r5" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>"#
                ),
            ),
            (
                "xl/worksheets/data.xml",
                format!(
                    r#"<x:worksheet xmlns:x="{MAIN}"><x:sheetPr codeName="Data"/><x:dimension ref="A1:F5"/><x:sheetData><x:row r="1" spans="1:6"><x:c r="B1" s="2" t="s"><x:v>0</x:v></x:c><x:c r="E1"><x:f>1+2</x:f><x:v>3</x:v></x:c></x:row><x:row r="5" spans="1:6"/></x:sheetData><x:mergeCells><x:mergeCell ref="A5:B5"/></x:mergeCells></x:worksheet>"#
                ),
            ),
            (
                "xl/worksheets/other.xml",
                format!(
                    r#"<worksheet xmlns="{MAIN}"><sheetData><row r="1"><c r="A1" t="b"><v>0</v></c></row></sheetData></worksheet>"#
                ),
            ),
            (
                "xl/sharedStrings.xml",
                format!(
                    r#"<sst xmlns="{MAIN}"><si><r><t>之前</t></r><r><t xml:space="preserve"> &amp; 现在</t></r></si></sst>"#
                ),
            ),
            (
                "xl/calcChain.xml",
                format!(r#"<calcChain xmlns="{MAIN}"><c r="E1" i="1"/></calcChain>"#),
            ),
        ];
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (path, data) in parts {
            zip.start_file(path, opts).unwrap();
            zip.write_all(data.as_bytes()).unwrap();
        }
        zip.start_file("xl/vbaProject.bin", opts).unwrap();
        zip.write_all(b"opaque VBA fixture\0\xff").unwrap();
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn edits_only_targeted_cells_and_refreshes_formula_calculation() {
        let source = macro_workbook();
        let literal = " =2+3 _x0041_ & <中>\r\n".to_owned();
        let edits = [
            edit("F7", CellContent::Boolean(true)),
            edit("B1", CellContent::Text(literal.clone())),
            edit("A1", CellContent::Number(12.5)),
            edit("D3", CellContent::Number(6.0)),
            edit("XFD8", CellContent::Boolean(false)),
            edit("F5", CellContent::Number(4.0)),
        ];
        assert_eq!(inspect(&source, true).unwrap(), ["中文数据", "作为参照"]);
        assert!(inspect(&source, false).is_err());
        let changes = preview(&source, true, &edits).unwrap();
        assert_eq!(changes[0].cell, "F7");
        assert_eq!(
            changes[1].before,
            json!({"kind":"text","value":"之前 & 现在"})
        );
        let edited = rewrite(&source, true, &edits).unwrap();
        for change in preview(&edited, true, &edits).unwrap() {
            assert_eq!(change.before, change.after);
        }
        let mut original = ZipArchive::new(Cursor::new(source.as_slice())).unwrap();
        let mut edited = ZipArchive::new(Cursor::new(edited.as_slice())).unwrap();
        for name in [
            "xl/worksheets/other.xml",
            "xl/vbaProject.bin",
            "xl/sharedStrings.xml",
            "_rels/.rels",
        ] {
            assert_eq!(part(&mut original, name), part(&mut edited, name), "{name}");
        }
        assert!(edited.by_name("xl/calcChain.xml").is_err());
        assert!(!read_part(&mut edited, "xl/_rels/workbook.xml.rels")
            .unwrap()
            .contains("calcChain"));
        assert!(!read_part(&mut edited, "[Content_Types].xml")
            .unwrap()
            .contains("calcChain"));
        let workbook = read_part(&mut edited, "xl/workbook.xml").unwrap();
        assert!(workbook.contains(r#"codeName="ThisWorkbook""#));
        assert!(workbook.contains(r#"fullCalcOnLoad="1""#));
        let sheet = read_part(&mut edited, "xl/worksheets/data.xml").unwrap();
        assert!(sheet.contains(r#"<x:c r="B1" s="2" t="inlineStr">"#));
        assert!(sheet.contains(r#"<x:c r="E1"><x:f>1+2</x:f><x:v>3</x:v></x:c>"#));
        assert!(sheet.contains(r#"<x:dimension ref="A1:XFD8"/>"#));
        assert!(
            sheet.contains(r#"<x:row r="3"><x:c r="D3"><x:v>6</x:v></x:c></x:row><x:row r="5""#)
        );
    }

    #[test]
    fn handles_empty_sheet_and_refuses_merged_or_array_cells() {
        let source = macro_workbook();
        assert!(preview(
            &source,
            true,
            &[edit("A5", CellContent::Text("合并格".into()))]
        )
        .is_err());
        let edits = [(0, &edit("C3", CellContent::Text("字符串".into())))];
        let empty = format!(r#"<worksheet xmlns="{MAIN}"><sheetData/></worksheet>"#);
        let updated = edit_sheet(
            parse(&empty).unwrap().root_element(),
            &empty,
            &edits,
            &[],
            None,
        )
        .unwrap()
        .1;
        assert!(updated.contains(r#"<sheetData><row r="3"><c r="C3" t="inlineStr">"#));
        let blocked = format!(
            r#"<worksheet xmlns="{MAIN}"><sheetData><row r="3"><c r="B3"><f t="array" ref="B3:C4">1</f></c></row></sheetData></worksheet>"#
        );
        assert!(edit_sheet(
            parse(&blocked).unwrap().root_element(),
            &blocked,
            &edits,
            &[],
            None
        )
        .is_err());
        let protected = format!(
            r#"<worksheet xmlns="{MAIN}"><sheetData/><sheetProtection sheet="1"/></worksheet>"#
        );
        assert!(edit_sheet(
            parse(&protected).unwrap().root_element(),
            &protected,
            &edits,
            &[],
            None
        )
        .is_err());
        let unlocked_sheet = format!(
            r#"<worksheet xmlns="{MAIN}"><sheetData><row r="3"><c r="C3" s="1"/></row></sheetData><sheetProtection sheet="1"/></worksheet>"#
        );
        let styles = format!(
            r#"<styleSheet xmlns="{MAIN}"><cellXfs><xf/><xf applyProtection="1"><protection locked="0"/></xf></cellXfs></styleSheet>"#
        );
        let allowed = unlocked_styles(&styles).unwrap();
        assert!(edit_sheet(
            parse(&unlocked_sheet).unwrap().root_element(),
            &unlocked_sheet,
            &edits,
            &[],
            Some(&allowed)
        )
        .is_ok());
    }
}
