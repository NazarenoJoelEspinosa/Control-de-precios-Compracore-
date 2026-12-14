import "fake-indexeddb/auto";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SupplierImport from "../SupplierImport";
import { getDB, suppliersRepo, supplierColumnConfigRepo, priceListItemsRepo } from "@/lib/db";
import { buildSupplierPreview, persistSupplierImport, parsePriceBase, isUnitPriceColumn } from "@/lib/supplierImport";
import { suggestColumnMapping } from "@/lib/columnMapping";
import type { Supplier } from "@/types/database";
let renderer: ReactTestRenderer, supplier: Supplier;
const mapping={code:"CSP",alternateCode:"SKU",description:"Descripción",price:"Precio",base:"UM",currency:"Moneda"};
const money={numberFormat:"comma_decimal" as const,currencyChoices:{},askCurrency:true};
const options={mode:"quoted" as const,baseRules:{}};
function preview(rows: Record<string,unknown>[], useAlternateForConflicts=false) {
 return buildSupplierPreview({rows,headers:Object.keys(rows[0]),headerRowIndex:0},mapping,money,{...options,useAlternateForConflicts},"ARS");
}
const first={CSP:"REPETIDO",SKU:"118.0001",Descripción:"PRISIONERO 7/16 x 3",Precio:1000,UM:"UN.01000",Moneda:"ARS"};
const second={...first,SKU:"118.0002",Descripción:"PRISIONERO 9/16 x 3",Precio:2000};
function text(){return JSON.stringify(renderer.toJSON());}
function button(label:string){return renderer.root.findAllByType("button").find(b=>b.children.join("")===label)!;}
const csv="CSP;SKU;Descripción;Precio;UM;Moneda\nREPETIDO;118.0001;PRISIONERO 7/16 x 3;1000;UN.01000;ARS\nREPETIDO;118.0002;PRISIONERO 9/16 x 3;2000;UN.01000;ARS\nMarca: ARANDELAS;;;;;Moneda desconocida";
beforeEach(async()=>{
 const db=await getDB();for(const name of db.objectStoreNames)await db.clear(name);
 supplier=await suppliersRepo.create({name:"Proveedor de prueba",code:"P",email:"",phone:"",active:true,price_includes_vat:false,vat_rate:21,default_currency:"ARS",notes:""});
 await supplierColumnConfigRepo.save(supplier.id,{code_column:"CSP",alternate_code_column:"SKU",description_column:"Descripción",price_column:"Precio",unit_column:null,brand_column:null,ean_column:null,currency_column:"Moneda",base_column:"UM",price_mode:"quoted",price_number_format:"comma_decimal"});
});
afterEach(()=>act(()=>renderer?.unmount()));
async function mount(onApply:Parameters<typeof SupplierImport>[0]["onApply"]){
 await act(async()=>{renderer=create(<SupplierImport supplier={supplier} onApply={onApply}/>);});
 await act(async()=>{await renderer.root.findByProps({type:"file"}).props.onChange({target:{files:[new File([csv],"lista.csv",{type:"text/csv"})]}});});
}
describe("bloqueos visibles al procesar",()=>{
 it("explica que omitir filas incompletas no resuelve códigos repetidos y abre sólo esos conflictos",async()=>{
  await mount(vi.fn().mockResolvedValue(undefined));
  const omit=renderer.root.findAllByType("input").find(i=>i.props.type==="checkbox"&&!i.props["aria-label"]&&i.parent?.children.some(c=>typeof c==="string"&&c.includes("Revisé los problemas")))!;
  act(()=>omit.props.onChange({target:{checked:true}}));
  expect(button("Procesar comparación").props.disabled).toBe(true);
  expect(text()).toContain("La casilla de omitir filas incompletas no resuelve estos conflictos");
  await act(async()=>{button("Ver las filas en conflicto").props.onClick();});
  expect(renderer.root.findByProps({"aria-label":"Filtrar vista previa"}).props.value).toBe("conflicts");
  expect(renderer.root.findAllByType("tbody")[0].findAllByType("tr")).toHaveLength(2);
 });
 it("conserva ambas filas con SKU único, habilita procesar y recuerda la elección sin pedir moneda a una fila omitida",async()=>{
  let listId="";
  await mount(async input=>{listId=await persistSupplierImport(supplier.id,input.fileName,input.rows,input.mapping,input.money,input.options);});
  const omit=renderer.root.findAllByType("input").find(i=>i.props.type==="checkbox"&&!i.props["aria-label"]&&i.parent?.children.some(c=>typeof c==="string"&&c.includes("Revisé los problemas")))!;
  act(()=>omit.props.onChange({target:{checked:true}}));
  act(()=>renderer.root.findByProps({"aria-label":"Usar alternativos para códigos repetidos"}).props.onChange({target:{checked:true}}));
  expect(button("Procesar comparación").props.disabled).toBe(false);
  await act(async()=>{await button("Procesar comparación").props.onClick();});
  const items=await priceListItemsRepo.listByPriceList(listId);
  expect(items.map(i=>i.supplier_code).sort()).toEqual(["118.0001","118.0002"]);
  expect(items.every(i=>i.code_source==="alternate"&&i.price_basis?.quoted_quantity===1000)).toBe(true);
  expect((await supplierColumnConfigRepo.get(supplier.id))?.use_alternate_for_conflicts).toBe(true);
  act(()=>renderer.unmount());await mount(vi.fn().mockResolvedValue(undefined));
  expect(renderer.root.findByProps({"aria-label":"Usar alternativos para códigos repetidos"}).props.checked).toBe(true);
  expect(renderer.root.findByProps({"aria-live":"polite"}).findByType("b").children.join("")).toContain("0 códigos en conflicto");
  const config=await supplierColumnConfigRepo.get(supplier.id);
  expect(config?.ambiguous_primary_codes).toEqual(["REPETIDO"]);
  const partial=buildSupplierPreview({rows:[first],headers:Object.keys(first),headerRowIndex:0},mapping,money,{...options,useAlternateForConflicts:true,ambiguousCodes:config?.ambiguous_primary_codes},"ARS");
  expect(partial[0].item?.supplier_code).toBe("118.0001");
  const missing=buildSupplierPreview({rows:[{...first,SKU:""}],headers:Object.keys(first),headerRowIndex:0},mapping,money,{...options,useAlternateForConflicts:true,ambiguousCodes:config?.ambiguous_primary_codes},"ARS");
  expect(missing[0].status).toBe("error");
  const swapped={...mapping,code:"SKU",alternateCode:"CSP"};
  const remapped=buildSupplierPreview({rows:[first,second],headers:Object.keys(first),headerRowIndex:0},swapped,money,{...options,useAlternateForConflicts:true},"ARS");
  await persistSupplierImport(supplier.id,"columnas distintas.csv",remapped,swapped,money,{...options,useAlternateForConflicts:true});
  expect((await supplierColumnConfigRepo.get(supplier.id))?.ambiguous_primary_codes).toEqual([]);
 });
 it("mantiene la revisión si el SKU alternativo falta, también es ambiguo o colisiona con otro código",()=>{
  for(const rows of [[first,{...second,SKU:""}],[first,{...second,SKU:first.SKU}],[first,second,{...first,CSP:"118.0001",SKU:"OTRO",Descripción:"Otra pieza",Precio:5000}]]) {
   const result=preview(rows,true);
   expect(result.some(r=>r.status==="conflict")).toBe(true);
  }
 });
 it("reconoce las columnas de Efepe y separa precio por unidad de precio por UM",()=>{
  const result=suggestColumnMapping(["SKU","CSP","Descripción del Artículo","Unidad de Medida (UM)","Lista por UM","Lista por unidad"]);
  expect(result).toMatchObject({price:"Lista por UM",base:"Unidad de Medida (UM)"});
  expect(isUnitPriceColumn("Lista por unidad")).toBe(true);
  expect(isUnitPriceColumn("Lista por UM")).toBe(false);
  expect(["Kilogramos","Metros","Unidades","UN.01000","UN.00100"].map(v=>parsePriceBase(v))).toEqual([1,1,1,1000,100]);
  const rows=[{...first, "Lista por unidad":1}];
  expect(buildSupplierPreview({rows,headers:Object.keys(rows[0]),headerRowIndex:0},{...mapping,price:"Lista por unidad"},money,options,"ARS")[0].status).toBe("error");
 });
 it("no cambia códigos principales únicos ni multiplica filas idénticas",()=>{
  const result=preview([first,{...first}, {...second,CSP:"ÚNICO"}],true);
  expect(result.map(r=>r.status)).toEqual(["valid","identical","valid"]);
  expect(result.filter(r=>r.status==="valid").map(r=>r.code)).toEqual(["REPETIDO","ÚNICO"]);
 });
});
