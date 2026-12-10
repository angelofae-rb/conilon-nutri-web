"""Confere um backup contra o LEITOR do Android (BackupService.kt): cada campo que o Android lê
precisa estar presente com o tipo que o helper espera, ou ausente (vira o default)."""
import json, re, sys
src = open(sys.argv[1], encoding="utf-8").read()
data = json.load(open(sys.argv[2], encoding="utf-8"))
readers = {"toTalhao": "talhoes", "toSafra": "safras", "toInsumo": "insumos", "toAmostra": "amostras",
           "toAdubacao": "adubacoes", "toParcela": "parcelas"}
erros, lidos = [], {}
for fn, arr in readers.items():
    m = re.search(r"private fun JSONObject\.%s\(\) = \w+\((.*?)\n    \)" % fn, src, re.S)
    assert m, fn
    campos = re.findall(r'\b(str|dbl|int|lng|bool|strOrNull)\("(\w+)"', m.group(1))
    campos += [("lngOpt", c) for c in re.findall(r'getLong\("(\w+)"\)', m.group(1))]
    lidos[arr] = sorted({c for _, c in campos})
    for i, o in enumerate(data.get(arr, [])):
        for kind, c in campos:
            if c not in o or o[c] is None:
                if kind in ("str",) and c == "id": erros.append(f"{arr}[{i}] sem id")
                continue
            v = o[c]
            ok = {"str": isinstance(v, str), "strOrNull": isinstance(v, str),
                  "dbl": isinstance(v, (int, float)) and not isinstance(v, bool),
                  "int": isinstance(v, int) and not isinstance(v, bool),
                  "lng": isinstance(v, int) and not isinstance(v, bool),
                  "lngOpt": isinstance(v, int) and not isinstance(v, bool),
                  "bool": isinstance(v, bool)}[kind]
            if not ok: erros.append(f"{arr}[{i}].{c}: {type(v).__name__} ({v!r}), o Android lê com {kind}()")
        extras = set(o) - {c for _, c in campos}
        if extras: erros.append(f"aviso {arr}[{i}]: campos que o Android ignora: {sorted(extras)}")
if data.get("formato") != 1: erros.append("formato != 1")
ids = {t["id"] for t in data.get("talhoes", [])}
for arr in ("amostras", "adubacoes", "parcelas"):
    for o in data.get(arr, []):
        if o.get("talhaoId") is not None and o["talhaoId"] not in ids:
            erros.append(f"{arr} {o['id']}: talhão {o['talhaoId']} não existe (o Android descarta)")
print("\n".join(erros) if erros else "OK: compatível com o leitor do Android")
for a, c in lidos.items(): print(f"  {a}: {len(data.get(a, []))} registros, Android lê {len(c)} campos")
