"""Backup no formato exato do BackupService.toJson do Android (todos os campos, tipos iguais)."""
import json, sys
def am(id, talhao, stage, safra, **lab):
    base = dict(id=id, talhaoId=talhao, sampleNumber="L-%s" % id[-1], dateMillis=1758855600000, stageCode=stage,
        rowSpacing=3.0, plantSpacing=1.0, expectedYield=80.0, numSplits=4, ph=5.4, organicMatter=2.8,
        pMehlich=8.0, pRem=25.0, k=90.0, ca=1.8, mg=0.6, hAl=4.2, al=0.3, sulfur=6.0, clay=0.0,
        b=0.3, cu=0.8, fe=35.0, mn=9.0, zn=1.5, safraId=safra, subCa=0.0, subMg=0.0, subK=0.0, subHAl=0.0, subAl=0.0)
    base.update(lab); return base
ins = lambda id, name, **g: dict(dict(id=id, name=name, n=0.0, p2o5=0.0, k2o=0.0, ca=0.0, mg=0.0, s=0.0, b=0.0, cu=0.0,
        fe=0.0, mn=0.0, zn=0.0, mo=0.0, pricePerBag=0.0, bagWeightKg=50.0), **g)
root = {
  "formato": 1, "exportadoEmMillis": 1765390000000,
  "contagens": {"talhoes": 2, "safras": 2, "insumos": 4, "amostras": 3, "adubacoes": 2, "parcelas": 2},
  "talhoes": [
    dict(id="t-velho", name="Velho", producerName="Angelo", stageCode=0, rowSpacing=3.0, plantSpacing=1.0,
         expectedYield=80.0, numSplits=4, createdAtMillis=1750000000000, areaHa=2.23),
    dict(id="t-novo", name="Lavoura nova", producerName="", stageCode=1, rowSpacing=3.5, plantSpacing=0.9,
         expectedYield=0.0, numSplits=3, createdAtMillis=1760000000000, areaHa=1.5, plantingDateMillis=1754017200000),
  ],
  "safras": [dict(id="s-2526", name="Safra 25/26", isActive=False), dict(id="s-2627", name="Safra 26/27", isActive=True)],
  "insumos": [ins("i-ureia", "Ureia", n=45.0, pricePerBag=180.0), ins("i-map", "MAP", n=11.0, p2o5=48.0),
              ins("i-kcl", "Cloreto de Potássio", k2o=60.0), ins("i-190419", "19-04-19", n=19.0, p2o5=4.0, k2o=19.0, pricePerBag=165.5)],
  "amostras": [am("a-velho-1", "t-velho", 0, "s-2627"),
               am("a-novo-1", "t-novo", 1, "s-2627", k=50.0, subCa=0.3, subHAl=3.5, subAl=0.6, subMg=0.2, subK=20.0),
               am("a-avulsa", None, 0, None, ph=6.8, zn=1.0)],
  "adubacoes": [dict(id="ad-1", talhaoId="t-velho", dateMillis=1760500000000, productName="Ureia", type="N",
                     concentration=45.0, quantityKgHa=200.0, safraId="s-2627"),
                dict(id="plano:p-1:K", talhaoId="t-velho", dateMillis=1761000000000, productName="19-04-19", type="K",
                     concentration=19.0, quantityKgHa=579.0, safraId="s-2627")],
  "parcelas": [dict(id="p-1", talhaoId="t-velho", safraId="s-2627", ordem=1, dateMillis=1761000000000, insumoId="i-190419",
                    insumoName="19-04-19", nutrientType="N", doseKgHa=579.0, applied=True, notes=""),
               dict(id="p-2", talhaoId="t-velho", safraId="s-2627", ordem=2, dateMillis=1763600000000, insumoId=None,
                    insumoName="19-04-19", nutrientType="N", doseKgHa=579.0, applied=False, notes="depois da chuva")],
}
json.dump(root, open(sys.argv[1], "w"), ensure_ascii=False, indent=2)
