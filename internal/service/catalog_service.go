package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/migna27/abarrotes-el-profe-pos/internal/db"
	"github.com/migna27/abarrotes-el-profe-pos/internal/domain"
)

type CatalogService struct {
	database *db.Database
}

func NewCatalogService(database *db.Database) *CatalogService {
	return &CatalogService{database: database}
}

func calcMargin(cost, price float64) float64 {
	if price <= 0 {
		return 0
	}
	return domain.RoundCents(((price - cost) / price) * 100)
}

func (s *CatalogService) ListProducts(ctx context.Context, area, query string, lowStockOnly bool, includeInactive bool) ([]domain.Product, error) {
	sqlStr := `
SELECT id, sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at
FROM products WHERE 1=1`
	var args []any

	if !includeInactive {
		sqlStr += ` AND active = 1`
	}
	area = strings.ToUpper(strings.TrimSpace(area))
	if area == domain.AreaHardware || area == domain.AreaGrocery {
		sqlStr += ` AND area = ?`
		args = append(args, area)
	}
	q := strings.TrimSpace(query)
	if q != "" {
		like := "%" + strings.ToLower(q) + "%"
		sqlStr += ` AND (LOWER(sku) LIKE ? OR LOWER(name) LIKE ? OR LOWER(barcode) LIKE ? OR LOWER(department) LIKE ?)`
		args = append(args, like, like, like, like)
	}
	if lowStockOnly {
		sqlStr += ` AND stock <= min_stock`
	}
	sqlStr += ` ORDER BY area DESC, name ASC`

	rows, err := s.database.SQL.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.Product
	for rows.Next() {
		var p domain.Product
		var frac, cred, active int
		if err := rows.Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Area, &p.Department, &p.Unit, &frac, &p.Cost, &p.Price, &p.WholesalePrice, &p.Stock, &p.MinStock, &cred, &active, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.IsFractional = frac == 1
		p.CreditEligible = cred == 1
		p.Active = active == 1
		p.Stock = domain.RoundQty(p.Stock)
		p.MinStock = domain.RoundQty(p.MinStock)
		p.Cost = domain.RoundCents(p.Cost)
		p.Price = domain.RoundCents(p.Price)
		p.WholesalePrice = domain.RoundCents(p.WholesalePrice)
		p.MarginPct = calcMargin(p.Cost, p.Price)
		p.LowStock = p.Stock <= p.MinStock
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *CatalogService) GetByID(ctx context.Context, id int64) (*domain.Product, error) {
	var p domain.Product
	var frac, cred, active int
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT id, sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at
FROM products WHERE id = ?`, id).
		Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Area, &p.Department, &p.Unit, &frac, &p.Cost, &p.Price, &p.WholesalePrice, &p.Stock, &p.MinStock, &cred, &active, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	p.IsFractional = frac == 1
	p.CreditEligible = cred == 1
	p.Active = active == 1
	p.WholesalePrice = domain.RoundCents(p.WholesalePrice)
	p.MarginPct = calcMargin(p.Cost, p.Price)
	p.LowStock = p.Stock <= p.MinStock
	return &p, nil
}

// LookupByCode matches an exact SKU or barcode for fast eleventa keyboard/scanner entry.
func (s *CatalogService) LookupByCode(ctx context.Context, code string) (*domain.Product, error) {
	code = strings.TrimSpace(code)
	if code == "" {
		return nil, sql.ErrNoRows
	}
	var p domain.Product
	var frac, cred, active int
	err := s.database.SQL.QueryRowContext(ctx, `
SELECT id, sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at
FROM products
WHERE active = 1 AND (UPPER(sku) = UPPER(?) OR (barcode != '' AND barcode = ?))
LIMIT 1`, code, code).
		Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Area, &p.Department, &p.Unit, &frac, &p.Cost, &p.Price, &p.WholesalePrice, &p.Stock, &p.MinStock, &cred, &active, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	p.IsFractional = frac == 1
	p.CreditEligible = cred == 1
	p.Active = active == 1
	p.Stock = domain.RoundQty(p.Stock)
	p.MinStock = domain.RoundQty(p.MinStock)
	p.Cost = domain.RoundCents(p.Cost)
	p.Price = domain.RoundCents(p.Price)
	p.WholesalePrice = domain.RoundCents(p.WholesalePrice)
	p.MarginPct = calcMargin(p.Cost, p.Price)
	p.LowStock = p.Stock <= p.MinStock
	return &p, nil
}

type ProductInput struct {
	SKU            string  `json:"sku"`
	Barcode        string  `json:"barcode"`
	Name           string  `json:"name"`
	Area           string  `json:"area"`
	Department     string  `json:"department"`
	Unit           string  `json:"unit"`
	IsFractional   bool    `json:"is_fractional"`
	Cost           float64 `json:"cost"`
	Price          float64 `json:"price"`
	WholesalePrice float64 `json:"wholesale_price"`
	Stock          float64 `json:"stock"`
	MinStock       float64 `json:"min_stock"`
	CreditEligible bool    `json:"credit_eligible"`
	Active         *bool   `json:"active,omitempty"`
}

func validateProductInput(in *ProductInput) error {
	in.SKU = strings.ToUpper(strings.TrimSpace(in.SKU))
	in.Barcode = strings.TrimSpace(in.Barcode)
	in.Name = strings.TrimSpace(in.Name)
	in.Area = strings.ToUpper(strings.TrimSpace(in.Area))
	in.Department = strings.TrimSpace(in.Department)
	in.Unit = strings.TrimSpace(in.Unit)

	if in.SKU == "" || in.Name == "" || in.Unit == "" {
		return errors.New("código/SKU, descripción y unidad de medida son obligatorios")
	}
	if in.Area != domain.AreaHardware && in.Area != domain.AreaGrocery {
		return errors.New("el área debe ser FERRETERIA o ABARROTES")
	}
	if in.Cost < 0 || in.Price < 0 || in.WholesalePrice < 0 || in.MinStock < 0 || in.Stock < 0 {
		return errors.New("costos, precios y existencias no pueden ser negativos")
	}
	if in.Price == 0 {
		return errors.New("el precio de venta debe ser mayor a 0")
	}
	in.Cost = domain.RoundCents(in.Cost)
	in.Price = domain.RoundCents(in.Price)
	in.WholesalePrice = domain.RoundCents(in.WholesalePrice)
	in.Stock = domain.RoundQty(in.Stock)
	in.MinStock = domain.RoundQty(in.MinStock)
	return nil
}

func (s *CatalogService) CreateProduct(ctx context.Context, in ProductInput, userID int64) (*domain.Product, error) {
	if err := validateProductInput(&in); err != nil {
		return nil, err
	}
	now := time.Now().Format(time.RFC3339)
	var id int64
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		frac := 0
		if in.IsFractional {
			frac = 1
		}
		cred := 0
		if in.CreditEligible {
			cred = 1
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO products (sku, barcode, name, area, department, unit, is_fractional, cost, price, wholesale_price, stock, min_stock, credit_eligible, active, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
			in.SKU, in.Barcode, in.Name, in.Area, in.Department, in.Unit, frac, in.Cost, in.Price, in.WholesalePrice, in.Stock, in.MinStock, cred, now)
		if err != nil {
			return fmt.Errorf("no se pudo crear el producto (¿código duplicado?): %w", err)
		}
		id, _ = res.LastInsertId()
		if in.Stock > 0 {
			if _, err := tx.ExecContext(ctx, `
INSERT INTO inventory_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_folio, user_id, terminal_id, created_at)
VALUES (?, 'ENTRADA', ?, 0, ?, 'Stock inicial de alta de producto', ?, ?, 'ADMIN', ?)`,
				id, in.Stock, in.Stock, in.SKU, userID, now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetByID(ctx, id)
}

func (s *CatalogService) UpdateProduct(ctx context.Context, id int64, in ProductInput) (*domain.Product, error) {
	if err := validateProductInput(&in); err != nil {
		return nil, err
	}
	now := time.Now().Format(time.RFC3339)
	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		frac := 0
		if in.IsFractional {
			frac = 1
		}
		cred := 0
		if in.CreditEligible {
			cred = 1
		}
		active := 1
		if in.Active != nil && !*in.Active {
			active = 0
		}
		res, err := tx.ExecContext(ctx, `
UPDATE products
SET sku = ?, barcode = ?, name = ?, area = ?, department = ?, unit = ?, is_fractional = ?,
    cost = ?, price = ?, wholesale_price = ?, min_stock = ?, credit_eligible = ?, active = ?, updated_at = ?
WHERE id = ?`,
			in.SKU, in.Barcode, in.Name, in.Area, in.Department, in.Unit, frac, in.Cost, in.Price, in.WholesalePrice, in.MinStock, cred, active, now, id)
		if err != nil {
			return fmt.Errorf("no se pudo actualizar el producto: %w", err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return sql.ErrNoRows
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetByID(ctx, id)
}

type MovementInput struct {
	Type     string  `json:"type"` // ENTRADA | AJUSTE | MERMA
	Quantity float64 `json:"quantity"`
	Reason   string  `json:"reason"`
}

// RegisterMovement records ENTRADA (add stock), MERMA (subtract stock), or AJUSTE (set absolute physical stock).
func (s *CatalogService) RegisterMovement(ctx context.Context, productID int64, in MovementInput, userID int64) (*domain.Product, *domain.InventoryMovement, error) {
	mType := strings.ToUpper(strings.TrimSpace(in.Type))
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return nil, nil, errors.New("el motivo del movimiento es obligatorio")
	}
	if mType != domain.MoveIn && mType != domain.MoveAdjust && mType != domain.MoveShrink {
		return nil, nil, errors.New("tipo de movimiento inválido (use ENTRADA, AJUSTE o MERMA)")
	}
	if in.Quantity < 0 {
		return nil, nil, errors.New("la cantidad no puede ser negativa")
	}

	now := time.Now().Format(time.RFC3339)
	var mov domain.InventoryMovement

	err := s.database.WithWriteTx(ctx, func(tx *sql.Tx) error {
		var prevStock float64
		var sku, name, unit string
		var isFrac int
		err := tx.QueryRowContext(ctx, `SELECT sku, name, unit, is_fractional, stock FROM products WHERE id = ?`, productID).
			Scan(&sku, &name, &unit, &isFrac, &prevStock)
		if err != nil {
			return err
		}
		qty := domain.RoundQty(in.Quantity)
		if isFrac == 0 && qty != float64(int64(qty)) {
			return fmt.Errorf("el producto %s no admite cantidades fraccionarias", name)
		}

		var newStock float64
		var delta float64
		switch mType {
		case domain.MoveIn:
			if qty <= 0 {
				return errors.New("la entrada debe ser mayor a 0")
			}
			newStock = domain.RoundQty(prevStock + qty)
			delta = qty
		case domain.MoveShrink:
			if qty <= 0 {
				return errors.New("la merma debe ser mayor a 0")
			}
			if qty > prevStock+1e-9 {
				return fmt.Errorf("merma superior a la existencia actual (%.3f %s)", prevStock, unit)
			}
			newStock = domain.RoundQty(prevStock - qty)
			delta = -qty
		case domain.MoveAdjust:
			newStock = qty
			delta = domain.RoundQty(newStock - prevStock)
		}

		if _, err := tx.ExecContext(ctx, `UPDATE products SET stock = ?, updated_at = ? WHERE id = ?`, newStock, now, productID); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `
INSERT INTO inventory_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_folio, user_id, terminal_id, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ADMIN', ?)`,
			productID, mType, delta, prevStock, newStock, reason, sku, userID, now)
		if err != nil {
			return err
		}
		mid, _ := res.LastInsertId()
		mov = domain.InventoryMovement{
			ID:             mid,
			ProductID:      productID,
			ProductSKU:     sku,
			ProductName:    name,
			Unit:           unit,
			Type:           mType,
			Quantity:       delta,
			PreviousStock:  prevStock,
			NewStock:       newStock,
			Reason:         reason,
			ReferenceFolio: sku,
			UserID:         userID,
			TerminalID:     "ADMIN",
			CreatedAt:      now,
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	prod, err := s.GetByID(ctx, productID)
	return prod, &mov, err
}

func (s *CatalogService) ListMovements(ctx context.Context, productID int64, limit int) ([]domain.InventoryMovement, error) {
	if limit <= 0 || limit > 300 {
		limit = 100
	}
	sqlStr := `
SELECT m.id, m.product_id, p.sku, p.name, p.unit, m.type, m.quantity, m.previous_stock, m.new_stock,
       m.reason, m.reference_folio, m.user_id, u.name, m.terminal_id, m.created_at
FROM inventory_movements m
JOIN products p ON p.id = m.product_id
JOIN users u ON u.id = m.user_id`
	var args []any
	if productID > 0 {
		sqlStr += ` WHERE m.product_id = ?`
		args = append(args, productID)
	}
	sqlStr += ` ORDER BY m.id DESC LIMIT ?`
	args = append(args, limit)

	rows, err := s.database.SQL.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []domain.InventoryMovement
	for rows.Next() {
		var m domain.InventoryMovement
		if err := rows.Scan(&m.ID, &m.ProductID, &m.ProductSKU, &m.ProductName, &m.Unit, &m.Type,
			&m.Quantity, &m.PreviousStock, &m.NewStock, &m.Reason, &m.ReferenceFolio,
			&m.UserID, &m.UserName, &m.TerminalID, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
