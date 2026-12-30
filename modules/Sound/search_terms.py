"""The same Unicode token rules are used when indexing and querying."""
import re
import unicodedata
from functools import lru_cache
LATIN = re.compile(r'[a-z0-9]+|[\u3400-\u9fff]+|[^\W\d_]+', re.UNICODE)
def normalized(s):
    return unicodedata.normalize('NFKC', str(s)).casefold()
def ideograph(ch):
    return '\u3400' <= ch <= '\u9fff'
@lru_cache(maxsize=12000)
def tokens(text):
    terms=set()
    for m in LATIN.finditer(normalized(text)):
        s=m.group()
        if ideograph(s[0]):
            terms.update(s[i:i+2] for i in range(len(s)-1)); terms.add(s[-1])
        else:
            terms.add(s)
    return ' '.join(sorted(terms))
def query_expr(query):
    result=[]
    for m in LATIN.finditer(normalized(query)):
        s=m.group()
        if ideograph(s[0]) and len(s)>1:
            result.extend('"'+s[i:i+2]+'"' for i in range(len(s)-1))
        else:
            result.append('"'+s.replace('"','""')+'"*')
    return ' AND '.join(dict.fromkeys(result[:48]))
