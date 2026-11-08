# Archived research evidence; writes adjacent result files. Inspect and run only in a disposable copy.
"""Offline document/contract checks only. No DayPage runtime, network or private data."""
from pathlib import Path
import json, hashlib
from jsonschema import Draft202012Validator, FormatChecker
p=Path(__file__).parent
s=json.loads((p/'schema.json').read_text())
Draft202012Validator.check_schema(s)
checks=[{'name':'JSON Schema draft 2020-12 structure','status':'passed'}]
x=json.loads((p/'examples.json').read_text())
for sample in x['objects']:
 schema={'$schema':s['$schema'],'$defs':s['$defs'],'$ref':'#/$defs/'+sample['schema']}
 Draft202012Validator(schema,format_checker=FormatChecker()).validate(sample['value'])
 checks.append({'name':'synthetic '+sample['schema']+' shape','status':'passed'})
record=x['objects'][0]['value']; source=x['objects'][1]['value']; claim=x['objects'][2]['value']
assert record['content_hash']==hashlib.sha256(record['body'].encode()).hexdigest()
span=claim['sources'][0]; data=source['content'].encode()
assert 0<=span['start']<span['end']<=len(data)
assert span['source_hash']==source['content_hash']
assert hashlib.sha256(data[span['start']:span['end']]).hexdigest()==span['quote_hash']
checks.append({'name':'synthetic UTF-8 source span and hash resolves exact bytes','status':'passed'})
# Negative shape probe
bad={**claim,'confidence':1.1}
assert list(Draft202012Validator({'$defs':s['$defs'],'$ref':'#/$defs/Claim'}).iter_errors(bad))
checks.append({'name':'out-of-range confidence negative fixture rejected','status':'passed'})
api=json.loads((p/'api-events.json').read_text()); assert len(api['endpoints'])==13
assert len(x['scenarios'])==3
checks.append({'name':'13 endpoint drafts and 3 synthetic scenario definitions present','status':'passed'})
# Source references name existing files and one-based lines; does not execute source.
import re
text=(p/'REPORT.md').read_text()
refs=re.findall(r'\]\((/Users/[^)]+):(\d+)\)',text)
for name,line in refs:
 f=Path(name); assert f.is_file(),name
 assert 1<=int(line)<=len(f.read_text().splitlines()),(name,line)
checks.append({'name':str(len(refs))+' local source references resolve to files and line bounds','status':'passed'})
for f in p.glob('*.json'):json.loads(f.read_text())
checks.append({'name':'all delivered JSON parses','status':'passed'})
result={'scope':'offline design-document checks; no runtime simulation or production validation','checks':checks,'limitations':['No repository tests/build','No database migration/RLS execution','No actual device/media/sync/authorization/deletion test','Sequence diagrams reviewed as text; not rendered']}
(p/'validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
print(json.dumps(result,ensure_ascii=False,indent=2))
